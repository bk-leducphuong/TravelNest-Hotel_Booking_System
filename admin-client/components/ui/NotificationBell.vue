<script setup lang="ts">
import { Bell } from "lucide-vue-next";
import type { Socket } from "socket.io-client";
import { connectChatSocket } from "~/services/chatSocket";
import {
  fetchUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type PropertyNotification,
} from "~/services/api/notifications";

const { t } = useI18n();

const notifications = ref<PropertyNotification[]>([]);
const unread = ref(0);
const total = ref(0);
const page = ref(1);
const limit = 20;
const loading = ref(false);
const loadingMore = ref(false);
const visible = ref(false);

let socket: Socket | null = null;

const hasMore = computed(() => notifications.value.length < total.value);

function dedupe(items: PropertyNotification[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

async function refreshUnread() {
  try {
    unread.value = await fetchUnreadCount();
  } catch {
    // Keep the previous value; the next reconnect reconciles.
  }
}

async function load({ reset = true, nextPage = 1 } = {}) {
  loading.value = reset;
  try {
    const response = await listNotifications(nextPage, limit);
    const fetched = response.data ?? [];
    notifications.value = dedupe(
      reset ? fetched : [...notifications.value, ...fetched]
    );
    page.value = response.meta?.page ?? nextPage;
    total.value = response.meta?.total ?? notifications.value.length;
  } finally {
    loading.value = false;
  }
}

async function loadMore() {
  if (loadingMore.value || !hasMore.value) return;
  loadingMore.value = true;
  try {
    await load({ reset: false, nextPage: page.value + 1 });
  } finally {
    loadingMore.value = false;
  }
}

async function refreshAll() {
  await Promise.all([load(), refreshUnread()]);
}

function handleNewNotification(data: PropertyNotification) {
  if (!data?.id) return;
  const index = notifications.value.findIndex((item) => item.id === data.id);
  if (index >= 0) notifications.value.splice(index, 1, data);
  else {
    notifications.value.unshift(data);
    total.value += 1;
  }
}

function handleUnreadCount(payload: { count?: number }) {
  if (typeof payload?.count === "number") unread.value = payload.count;
}

function handleReconnect() {
  refreshAll();
}

async function connect() {
  socket = await connectChatSocket();
  if (!socket) return;

  socket.on("notification:new", handleNewNotification);
  socket.on("notifications:unreadCountUpdate", handleUnreadCount);
  socket.on("connect", handleReconnect);
}

async function openNotification(notification: PropertyNotification) {
  visible.value = false;

  if (!notification.is_read) {
    notification.is_read = true;
    unread.value = Math.max(0, unread.value - 1);
    try {
      await markNotificationRead(notification.id);
    } catch {
      notification.is_read = false;
      await refreshUnread();
      ElMessage?.error?.(t("notifications.markReadError"));
    }
  }

  if (notification.action_url) {
    await navigateTo(notification.action_url);
  }
}

async function markAll() {
  try {
    await markAllNotificationsRead();
    notifications.value.forEach((notification) => {
      notification.is_read = true;
    });
    unread.value = 0;
    await refreshUnread();
  } catch {
    await refreshAll();
    ElMessage?.error?.(t("notifications.markReadError"));
  }
}

onMounted(async () => {
  await refreshAll();
  await connect();
});

onBeforeUnmount(() => {
  if (!socket) return;
  socket.off("notification:new", handleNewNotification);
  socket.off("notifications:unreadCountUpdate", handleUnreadCount);
  socket.off("connect", handleReconnect);
});
</script>

<template>
  <el-popover v-model:visible="visible" placement="bottom-end" :width="360" trigger="click">
    <template #reference>
      <button
        type="button"
        class="flex min-h-10 min-w-10 items-center justify-center rounded-full text-ink"
        :aria-label="$t('notifications.title')"
      >
        <el-badge :value="unread" :hidden="unread === 0" :max="99">
          <Bell :size="20" aria-hidden="true" />
        </el-badge>
      </button>
    </template>

    <div class="max-h-[460px] overflow-y-auto">
      <div class="flex items-center justify-between border-b border-gray-100 px-1 pb-2">
        <span class="text-sm font-medium text-ink">{{ $t("notifications.title") }}</span>
        <button
          v-if="unread > 0"
          type="button"
          class="text-xs text-brand"
          @click="markAll"
        >
          {{ $t("notifications.markAllRead") }}
        </button>
      </div>

      <el-empty
        v-if="!loading && notifications.length === 0"
        :description="$t('notifications.empty')"
        :image-size="60"
      />

      <button
        v-for="notification in notifications"
        :key="notification.id"
        type="button"
        class="flex w-full items-start gap-3 rounded-lg px-2 py-3 text-left hover:bg-gray-50"
        @click="openNotification(notification)"
      >
        <el-badge is-dot :hidden="notification.is_read" class="mt-1 shrink-0">
          <Bell :size="16" class="text-brand" aria-hidden="true" />
        </el-badge>
        <span class="min-w-0">
          <span class="block text-sm font-medium text-ink">{{ notification.title }}</span>
          <span class="block text-xs text-muted">{{ notification.message }}</span>
        </span>
      </button>

      <div v-if="hasMore" class="pt-2 text-center">
        <el-button size="small" :loading="loadingMore" @click="loadMore">
          {{ $t("notifications.loadMore") }}
        </el-button>
      </div>
    </div>
  </el-popover>
</template>
