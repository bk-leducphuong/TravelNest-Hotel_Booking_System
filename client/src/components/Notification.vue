<template>
  <ElPopover
    v-model:visible="isNotificationPopupVisible"
    placement="bottom"
    :width="350"
    trigger="click"
    popper-class="notification-popover"
  >
    <template #reference>
      <li style="position: relative">
        <button
          type="button"
          class="guest-notification-trigger"
          :aria-label="$t('misc.notifications.title')"
        >
          <ElBadge :value="numberOfNewNotifications" :hidden="numberOfNewNotifications === 0">
            <ElIcon :size="20"><Bell /></ElIcon>
          </ElBadge>
        </button>
      </li>
    </template>

    <template #default>
      <div class="notification-container">
        <FeedbackMessage v-if="feedback" v-bind="feedback" @dismiss="clearFeedback" />
        <!-- Notification Header -->
        <div class="notification-header">
          <div class="notification-title">
            <span>{{ $t('misc.notifications.title') }}</span>
          </div>
          <div v-if="numberOfNewNotifications > 0" class="mark-all-read-btn" @click="markAllRead()">
            <span>{{ $t('misc.notifications.markAllRead') }}</span>
          </div>
        </div>

        <!-- Notification Content -->
        <div class="notification-content">
          <FeedbackMessage v-if="loadError" retryable @retry="getNotifiactions" />
          <!-- Empty state -->
          <ElEmpty
            v-if="!loadError && notifications.length === 0"
            :description="$t('misc.notifications.empty')"
            :image-size="80"
          />

          <!-- Notification items -->
          <div
            v-for="notification in notifications"
            :key="notification.id"
            class="notification-item"
            @click="viewDetails(notification)"
          >
            <div class="notification-icon">
              <ElIcon :size="20" color="#409eff">
                <Bell />
              </ElIcon>
            </div>
            <div class="notification-text">
              <div class="notification-message">
                <ElBadge is-dot :hidden="notification.is_read" class="notification-dot">
                  <span>{{ notification.message }}</span>
                </ElBadge>
              </div>
              <p class="notification-time">{{ formatTime(notification.created_at) }}</p>
            </div>
          </div>
        </div>

        <div v-if="hasMore" class="notification-footer">
          <ElButton size="small" :loading="loadingMore" @click="loadMore">
            {{ $t('misc.notifications.loadMore') }}
          </ElButton>
        </div>
      </div>
    </template>
  </ElPopover>
</template>

<script>
  import { mapGetters } from 'vuex';
  import { getUserSocket } from '@/services/userSocket';
  import { NotificationService } from '@/services/notification.service';
  import sectionFeedback from '@/mixins/sectionFeedback';
  import { Bell } from '@element-plus/icons-vue';

  export default {
    components: {
      Bell,
    },
    mixins: [sectionFeedback],
    data() {
      return {
        isNotificationPopupVisible: false,
        loadError: false,
        notifications: [],
        numberOfNewNotifications: 0,
        page: 1,
        limit: 20,
        total: 0,
        loadingMore: false,
        userSocket: null,
      };
    },
    computed: {
      ...mapGetters('auth', ['isUserAuthenticated', 'getUserId']),
      hasMore() {
        return this.notifications.length < this.total;
      },
    },
    async mounted() {
      if (this.isUserAuthenticated) {
        await this.refreshAll();
        await this.connectNotificationSocket();
      }
    },
    methods: {
      async connectNotificationSocket() {
        if (!this.isUserAuthenticated) {
          console.log('[Notification] user not authenticated, skip /user socket connection');
          return;
        }

        this.userSocket = await getUserSocket();
        this.userSocket.on('notification:new', this.handleNotificationReceived);
        this.userSocket.on('notifications:unreadCountUpdate', this.handleUnreadCountUpdate);
        // A reconnect can miss socket hints; reconcile with the authoritative API.
        this.userSocket.on('connect', this.handleSocketReconnect);
      },
      handleSocketReconnect() {
        this.refreshAll();
      },
      handleNotificationReceived(data) {
        if (!data?.id) return;

        const index = this.notifications.findIndex((item) => item.id === data.id);
        if (index >= 0) {
          this.notifications.splice(index, 1, data);
        } else {
          this.notifications.unshift(data);
          this.total += 1;
        }

        this.isNotificationPopupVisible = true;

        setTimeout(() => {
          this.isNotificationPopupVisible = false;
        }, 5000);
      },
      handleUnreadCountUpdate(payload) {
        if (typeof payload?.count === 'number') {
          this.numberOfNewNotifications = payload.count;
        }
      },
      async refreshAll() {
        await Promise.all([this.getNotifiactions(), this.refreshUnreadCount()]);
      },
      async refreshUnreadCount() {
        try {
          const response = await NotificationService.getUnreadCount();
          this.numberOfNewNotifications = response?.data?.unreadCount ?? 0;
        } catch (error) {
          // Keep the last known count; the next mutation/reconnect reconciles it.
          console.error('Failed to load unread notification count:', error);
        }
      },
      async getNotifiactions({ reset = true, page = 1 } = {}) {
        this.loadError = false;
        try {
          const response = await NotificationService.getNotifications({ page, limit: this.limit });
          const fetched = response.data || [];

          if (reset) {
            this.notifications = this.dedupeNotifications(fetched);
          } else {
            this.notifications = this.dedupeNotifications([...this.notifications, ...fetched]);
          }

          this.page = response.meta?.page || page;
          this.total = response.meta?.total ?? this.notifications.length;
        } catch (error) {
          this.loadError = true;
        }
      },
      async loadMore() {
        if (this.loadingMore || !this.hasMore) return;

        this.loadingMore = true;
        try {
          await this.getNotifiactions({ reset: false, page: this.page + 1 });
        } finally {
          this.loadingMore = false;
        }
      },
      dedupeNotifications(items) {
        const seen = new Set();
        return items.filter((item) => {
          if (!item?.id || seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
      },
      async markAllRead() {
        this.clearFeedback();
        try {
          await NotificationService.markAllAsRead();
          this.notifications.forEach((notification) => {
            notification.is_read = true;
          });
          this.numberOfNewNotifications = 0;
          await this.refreshUnreadCount();

          this.showSuccess(this.$t('misc.notifications.allMarkedRead'));
        } catch (error) {
          await this.refreshAll();
          this.showError(this.$t('misc.notifications.markReadError'));
          console.error(error);
        }
      },
      formatTime(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';

        const diffMs = Date.now() - date.getTime();
        const minutes = Math.round(diffMs / 60000);
        if (minutes < 1) return this.$t('misc.notifications.justNow');
        if (minutes < 60) return this.$t('misc.notifications.minutesAgo', { count: minutes });
        const hours = Math.round(minutes / 60);
        if (hours < 24) {
          return this.$t(
            hours === 1 ? 'misc.notifications.hourAgo' : 'misc.notifications.hoursAgo',
            { count: hours }
          );
        }
        const days = Math.round(hours / 24);
        if (days < 30) {
          return this.$t(days === 1 ? 'misc.notifications.dayAgo' : 'misc.notifications.daysAgo', {
            count: days,
          });
        }
        return date.toLocaleDateString();
      },
      async viewDetails(notification) {
        // Mark notification as read when clicked (persist to the backend).
        if (!notification.is_read) {
          notification.is_read = true;
          this.numberOfNewNotifications = Math.max(0, this.numberOfNewNotifications - 1);

          try {
            await NotificationService.markAsRead(notification.id);
          } catch (error) {
            // Restore the optimistic state: an unread row must not stay hidden
            // after a failed write. Reconcile the badge with the API.
            notification.is_read = false;
            this.showError(this.$t('misc.notifications.markReadError'));
            await this.refreshUnreadCount();
            console.error('Failed to mark notification as read:', error);
          }
        }

        // Close popover
        this.isNotificationPopupVisible = false;

        // Follow the stored deep link after the read mutation settles. The API
        // only builds same-origin relative routes; keep the guard here as a
        // defence against a malformed/legacy row.
        const target =
          typeof notification.action_url === 'string' ? notification.action_url.trim() : '';
        if (target.startsWith('/') && !target.startsWith('//')) {
          try {
            await this.$router.push(target);
          } catch (error) {
            console.error('Failed to open notification action:', error);
          }
        }
      },
    },
    beforeUnmount() {
      if (this.userSocket) {
        this.userSocket.off('notification:new', this.handleNotificationReceived);
        this.userSocket.off('notifications:unreadCountUpdate', this.handleUnreadCountUpdate);
        this.userSocket.off('connect', this.handleSocketReconnect);
      }
    },
  };
</script>

<style lang="scss" scoped>
  @import '@/assets/styles/index.scss';

  // Notification container
  .notification-container {
    display: flex;
    flex-direction: column;
    max-height: 450px;
  }

  // Notification header
  .notification-header {
    @include flex-between;
    padding: $spacing-md $spacing-sm;
    border-bottom: 1px solid #f0f0f0;
    margin-bottom: $spacing-sm;
  }

  .notification-title {
    font-size: 17px;
    font-weight: 600;
    color: $text-primary;

    span {
      font-weight: 600;
    }
  }

  .mark-all-read-btn {
    color: #409eff;
    font-size: 14px;
    cursor: pointer;
    transition: opacity 0.3s;

    &:hover {
      opacity: 0.8;
    }

    span {
      font-size: 14px;
    }
  }

  // Notification content
  .notification-content {
    max-height: 320px;
    overflow-y: auto;
    padding: 0 $spacing-xs;

    // Custom scrollbar
    &::-webkit-scrollbar {
      width: 6px;
    }

    &::-webkit-scrollbar-track {
      background: #f1f1f1;
      border-radius: 3px;
    }

    &::-webkit-scrollbar-thumb {
      background: #c1c1c1;
      border-radius: 3px;

      &:hover {
        background: #a8a8a8;
      }
    }
  }

  .notification-item {
    display: flex;
    align-items: flex-start;
    padding: $spacing-md $spacing-sm;
    cursor: pointer;
    border-radius: $border-radius-sm;
    transition: background-color 0.3s;

    &:hover {
      background-color: #f5f7fa;
    }
  }

  .notification-icon {
    margin-right: $spacing-md;
    flex-shrink: 0;
    margin-top: 2px;
  }

  .notification-text {
    flex: 1;
    min-width: 0;

    .notification-message {
      margin-bottom: 4px;

      span {
        font-size: $font-size-sm;
        font-weight: 500;
        color: $text-primary;
        line-height: 1.4;
        word-wrap: break-word;
      }
    }

    .notification-time {
      margin: 0;
      font-size: $font-size-xs;
      color: $text-secondary;
    }
  }

  .notification-dot {
    :deep(.el-badge__content.is-dot) {
      right: -5px;
      top: 5px;
    }
  }

  // Notification footer
  .notification-footer {
    padding: $spacing-sm;
    text-align: center;
    border-top: 1px solid #f0f0f0;
    margin-top: $spacing-xs;
  }
</style>

<style lang="scss">
  // Global styles for popover (not scoped)
  @import '@/assets/styles/index.scss';

  .notification-popover {
    padding: 0 !important;

    .el-popover__title {
      display: none;
    }
  }
</style>

<style scoped>
  .guest-notification-trigger {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    background: transparent;
    color: var(--tn-muted);
    border: 0;
    border-radius: 10px;
    cursor: pointer;
  }
</style>
