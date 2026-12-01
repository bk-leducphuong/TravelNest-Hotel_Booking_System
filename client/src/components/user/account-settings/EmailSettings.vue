<script>
  import { mapGetters } from 'vuex';
  import sectionFeedback from '@/mixins/sectionFeedback';
  import { NotificationService } from '@/services/notification.service';

  export default {
    mixins: [sectionFeedback],
    data() {
      return {
        loading: true,
        saving: false,
        preferences: {
          transactionalEmail: true,
          optionalEmails: false,
          marketingEmail: false,
        },
      };
    },
    computed: {
      ...mapGetters('user', ['getUserInformation']),
    },
    async mounted() {
      try {
        const response = await NotificationService.getPreferences();
        this.preferences = {
          transactionalEmail: response?.data?.transactionalEmail ?? true,
          optionalEmails: response?.data?.optionalEmails ?? false,
          marketingEmail: response?.data?.marketingEmail ?? false,
        };
      } catch (error) {
        this.showError(this.$t('account.email.loadError'));
      } finally {
        this.loading = false;
      }
    },
    methods: {
      async save() {
        if (this.saving) return;
        this.saving = true;
        this.clearFeedback();
        try {
          const response = await NotificationService.updatePreferences(this.preferences);
          this.preferences = {
            transactionalEmail: response?.data?.transactionalEmail ?? false,
            optionalEmails: response?.data?.optionalEmails ?? false,
            marketingEmail: response?.data?.marketingEmail ?? false,
          };
          this.showSuccess(this.$t('account.email.saved'));
        } catch (error) {
          this.showError(this.$t('account.email.saveError'));
        } finally {
          this.saving = false;
        }
      },
    },
  };
</script>

<template>
  <section class="settings-panel">
    <header class="panel-header">
      <h1>{{ $t('account.email.title') }}</h1>
      <p>{{ $t('account.email.description') }}</p>
    </header>

    <FeedbackMessage v-if="feedback" v-bind="feedback" @dismiss="clearFeedback" />

    <article class="detail-card">
      <div class="detail-row">
        <div>
          <h2>{{ $t('account.email.accountEmail') }}</h2>
          <p>{{ getUserInformation?.email || $t('account.email.noEmailLoaded') }}</p>
        </div>
      </div>
    </article>

    <article class="detail-card">
      <h2>{{ $t('account.email.channelsTitle') }}</h2>
      <p class="channel-note">{{ $t('account.email.channelsDescription') }}</p>

      <label class="preference-row">
        <span>
          <strong>{{ $t('account.email.transactionalLabel') }}</strong>
          <small>{{ $t('account.email.transactionalHint') }}</small>
        </span>
        <ElSwitch v-model="preferences.transactionalEmail" :disabled="loading || saving" />
      </label>

      <label class="preference-row">
        <span>
          <strong>{{ $t('account.email.optionalLabel') }}</strong>
          <small>{{ $t('account.email.optionalHint') }}</small>
        </span>
        <ElSwitch v-model="preferences.optionalEmails" :disabled="loading || saving" />
      </label>

      <label class="preference-row">
        <span>
          <strong>{{ $t('account.email.marketingLabel') }}</strong>
          <small>{{ $t('account.email.marketingHint') }}</small>
        </span>
        <ElSwitch v-model="preferences.marketingEmail" :disabled="loading || saving" />
      </label>

      <ElButton type="primary" :loading="saving || loading" @click="save">
        {{ $t('account.email.save') }}
      </ElButton>
    </article>
  </section>
</template>

<style scoped>
  .settings-panel {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .panel-header,
  .detail-card {
    padding: 24px 28px;
    border: 1px solid var(--tn-border);
    border-radius: 20px;
    background: #fff;
  }

  .panel-header h1,
  .detail-card h2 {
    margin: 0 0 8px;
    color: var(--tn-ink);
  }

  .panel-header h1 {
    font-size: 24px;
    line-height: 1.3;
  }

  .detail-card h2 {
    font-size: 16px;
    font-weight: 600;
    line-height: 1.4;
  }

  .panel-header p,
  .detail-card p {
    margin: 0;
    color: var(--tn-muted);
    line-height: 1.6;
  }

  .detail-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
  }

  .channel-note {
    margin-bottom: 16px !important;
  }

  .preference-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 24px;
    padding: 16px 0;
    border-top: 1px solid var(--tn-border);
    cursor: pointer;
  }

  .preference-row strong {
    display: block;
    color: var(--tn-ink);
  }

  .preference-row small {
    display: block;
    margin-top: 4px;
    color: var(--tn-muted);
    line-height: 1.5;
  }

  @media (max-width: 768px) {
    .panel-header,
    .detail-card {
      padding: 20px;
    }

    .detail-row,
    .preference-row {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
