<script>
  import FeedbackMessage from '@/components/common/FeedbackMessage.vue';
  import { BookingService } from '@/services/booking.service';
  import { getUserSocket } from '@/services/userSocket';
  import { normalizeBooking, guestMoney, promotionBadgeDescriptor, promotionDisplayName } from '@/utils/guestPresentation';
  import { stayNights, formatStayDate } from '@/utils/stay';
  import { formatDateTime as formatDateTimeValue } from '@/utils/datetime';
  import { getFirstImageUrl } from '@/utils/images';
  import MediaImage from '@/components/ui/MediaImage.vue';
  import RefundTracker from '@/components/booking/RefundTracker.vue';
  export default {
    name: 'BookingRecord',
    components: { MediaImage, FeedbackMessage, RefundTracker },
    props: { code: { type: String, default: '' } },
    data() {
      return {
        booking: null,
        loading: false,
        failure: '',
        version: 0,
        socket: null,
        fallbackTimer: null,
        fallbackStartedAt: 0,
      };
    },
    computed: {
      cancellable() {
        return ['pending_payment', 'confirmed', 'payment_failed', 'checked_in'].includes(
          this.booking?.status
        );
      },
      statusText() {
        const key = `bookingStatus.${this.booking?.status}`;
        const label = this.$t(key);
        return label === key ? this.$t('guest.bookingStatus') : label;
      },
      payAtProperty() {
        return this.booking?.paymentPolicy === 'pay_at_property';
      },
      nights() {
        return stayNights(this.booking?.checkInDate, this.booking?.checkOutDate);
      },
    },
    watch: {
      code: {
        immediate: true,
        handler() {
          this.load();
        },
      },
    },
    async mounted() {
      await this.connectRealtime();
    },
    beforeUnmount() {
      this.version++;
      this.disconnectRealtime();
    },
    methods: {
      guestMoney,
      formatStayDate,
      formatDateTime(value) {
        return formatDateTimeValue(value, this.$i18n.locale);
      },
      getFirstImageUrl,
      promotionLabel(promotion) {
        const name = promotionDisplayName(promotion);
        if (name) return name;
        const descriptor = promotionBadgeDescriptor(promotion);
        return this.$t(descriptor.key, descriptor.params);
      },
      printBooking() {
        window.print();
      },
      async connectRealtime() {
        try {
          const socket = await getUserSocket();
          this.socket = socket;
          socket.on('booking:updated', this.handleBookingUpdated);
          socket.on('connect', this.handleSocketReconnect);
        } catch {
          this.socket = null;
        }
      },
      disconnectRealtime() {
        this.stopFallbackPolling();
        if (!this.socket) return;
        this.socket.off('booking:updated', this.handleBookingUpdated);
        this.socket.off('connect', this.handleSocketReconnect);
        this.socket = null;
      },
      handleSocketReconnect() {
        if (this.booking) this.load({ silent: true });
      },
      handleBookingUpdated(payload) {
        if (!payload) return;
        const currentId = this.booking?.id == null ? null : String(this.booking.id);
        const matchesId =
          payload.bookingId != null && currentId && String(payload.bookingId) === currentId;
        const matchesCode =
          payload.bookingCode &&
          (payload.bookingCode === this.booking?.booking_code || payload.bookingCode === this.code);
        if (matchesId || matchesCode) this.load({ silent: true });
      },
      startFallbackPolling() {
        const pending = ['pending_payment', 'payment_failed'].includes(this.booking?.status);
        if (!pending) {
          this.stopFallbackPolling();
          return;
        }
        if (this.fallbackTimer) return;
        this.fallbackStartedAt = Date.now();
        this.fallbackTimer = setInterval(() => {
          const elapsed = Date.now() - this.fallbackStartedAt;
          if (
            elapsed > 30000 ||
            !['pending_payment', 'payment_failed'].includes(this.booking?.status)
          ) {
            this.stopFallbackPolling();
            return;
          }
          this.load({ silent: true });
        }, 5000);
      },
      stopFallbackPolling() {
        if (this.fallbackTimer) {
          clearInterval(this.fallbackTimer);
          this.fallbackTimer = null;
        }
      },
      async load({ silent = false } = {}) {
        const version = ++this.version;
        if (!silent) {
          this.stopFallbackPolling();
          this.booking = null;
          this.failure = '';
          this.loading = true;
        }
        if (!this.code) {
          this.failure = 'guest.bookingNotFound';
          this.loading = false;
          return;
        }
        try {
          const response = await BookingService.getBookingByCode(this.code);
          if (version !== this.version) return;
          this.booking = normalizeBooking(response?.data);
          if (!this.booking?.booking_code) {
            if (!silent) this.failure = 'guest.bookingNotFound';
          } else {
            this.failure = '';
            this.startFallbackPolling();
          }
        } catch (error) {
          if (version !== this.version || silent) return;
          const status = error.response?.status;
          this.failure =
            status === 404
              ? 'guest.bookingNotFound'
              : status === 403
                ? 'guest.bookingForbidden'
                : 'guest.loadFailed';
        } finally {
          if (version === this.version) this.loading = false;
        }
      },
    },
  };
</script>
<template>
  <main id="guest-main" tabindex="-1" class="guest-page booking-record">
    <RouterLink to="/bookings" class="record-back">← {{ $t('account.menu.bookings') }}</RouterLink>
    <p v-if="loading" role="status" class="guest-section">{{ $t('guest.loading') }}</p>
    <FeedbackMessage
      v-else-if="failure"
      :title="$t(failure)"
      :message="$t('guest.bookingRecovery')"
      retryable
      @retry="load"
    />
    <template v-else-if="booking">
      <section class="record-banner">
        <div>
          <p class="record-eyebrow">
            {{ $t('guest.bookingReference') }} · {{ booking.booking_code }}
          </p>
          <h1 class="guest-page-title">{{ statusText }}</h1>
          <p>{{ booking.hotel.name }}</p>
          <p v-if="payAtProperty" class="record-payment-policy">
            {{ $t('bookingFlow.payAtPropertyNotice') }}
          </p>
        </div>
        <button
          type="button"
          class="guest-button guest-button-secondary no-print"
          @click="printBooking"
        >
          {{ $t('bookingFlow.printConfirmation') }}
        </button>
      </section>
      <div class="record-grid">
        <section class="guest-section">
          <h2>{{ $t('bookingFlow.yourBookingDetails') }}</h2>
          <div class="record-property">
            <MediaImage
              :src="getFirstImageUrl(booking.hotel.image_urls || booking.hotel.images)"
              :alt="booking.hotel.name || ''"
            />
            <div>
              <h3>{{ booking.hotel.name }}</h3>
              <p>{{ booking.hotel.address }}</p>
            </div>
          </div>
          <dl class="record-facts">
            <div>
              <dt>{{ $t('bookingFlow.checkIn') }}</dt>
              <dd>{{ formatStayDate(booking.checkInDate, $i18n.locale) }}</dd>
            </div>
            <div>
              <dt>{{ $t('bookingFlow.checkOut') }}</dt>
              <dd>{{ formatStayDate(booking.checkOutDate, $i18n.locale) }}</dd>
            </div>
            <div>
              <dt>{{ $t('bookingFlow.lengthOfStay') }}</dt>
              <dd>{{ $t('bookingFlow.nightPlural', { count: nights }) }}</dd>
            </div>
            <div>
              <dt>{{ $t('bookingFlow.bookedOnLabel') }}</dt>
              <dd>{{ formatDateTime(booking.created_at) }}</dd>
            </div>
            <div>
              <dt>{{ $t('hotelDetails.table.guests') }}</dt>
              <dd>{{ booking.numberOfGuests ?? '—' }}</dd>
            </div>
          </dl>
          <ul class="record-rooms">
            <li v-for="(room, index) in booking.rooms" :key="room.roomId || index">
              {{ room.roomName || $t('guest.room') }} × {{ room.quantity }}
            </li>
          </ul>
        </section>
        <aside class="guest-section">
          <h2>{{ $t('bookingFlow.priceSummary') }}</h2>
          <p v-if="booking.promotion" class="checkout-promotion">
            <span class="guest-pill">{{ $t('guest.checkout.saleBadge') }}</span>
            {{ promotionLabel(booking.promotion) }}
          </p>
          <dl v-if="booking.discountAmount > 0" class="record-price-lines">
            <div>
              <dt>{{ $t('bookingFlow.roomPrice') }}</dt>
              <dd>
                {{
                  guestMoney(
                    booking.priceBreakdown?.subtotal ?? booking.totalPrice + booking.discountAmount,
                    booking.currency,
                    $i18n.locale
                  )
                }}
              </dd>
            </div>
            <div class="record-discount">
              <dt>
                {{ $t('guest.checkout.discount', { name: promotionLabel(booking.promotion) }) }}
              </dt>
              <dd>−{{ guestMoney(booking.discountAmount, booking.currency, $i18n.locale) }}</dd>
            </div>
          </dl>
          <p class="record-total">
            {{ guestMoney(booking.totalPrice, booking.currency, $i18n.locale) }}
          </p>
          <p class="guest-subtitle">{{ $t('guest.bookingAmount') }}</p>
          <RouterLink
            v-if="booking.id"
            class="guest-button guest-button-secondary no-print"
            :to="{ path: '/messages', query: { bookingId: booking.id } }"
            >{{ $t('messages.messageHotel') }}</RouterLink
          >
          <RouterLink
            v-if="cancellable"
            class="guest-button guest-button-secondary no-print"
            :to="`/bookings/${encodeURIComponent(booking.booking_code)}/cancel`"
            >{{ $t('bookingFlow.cancelYourBooking') }}</RouterLink
          >
          <p v-if="cancellable" class="guest-subtitle">{{ $t('guest.cancellationReview') }}</p>
          <RouterLink class="record-browse no-print" to="/">{{
            $t('bookingFlow.bookAnotherRoom')
          }}</RouterLink>
        </aside>
      </div>
      <RefundTracker
        v-if="booking.status === 'cancelled'"
        class="record-refund"
        :booking-id="booking.id"
        :booking-code="booking.booking_code"
      />
    </template>
  </main>
</template>
<style scoped>
  .record-back {
    display: inline-block;
    margin-bottom: 24px;
    font-size: 13px;
  }
  .record-banner {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 20px;
    border-radius: 20px;
    padding: 28px;
    background: var(--tn-soft);
    margin-bottom: 24px;
    color: var(--tn-brand);
  }
  .record-banner p {
    margin: 8px 0 0;
  }
  .record-eyebrow {
    font-size: 12px;
  }
  .record-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr);
    align-items: start;
    gap: 24px;
  }
  .record-refund {
    margin-top: 24px;
  }
  .record-property {
    display: flex;
    align-items: center;
    gap: 20px;
    margin: 20px 0;
  }
  .record-property .guest-media {
    width: 110px;
    height: 100px;
    flex-shrink: 0;
  }
  .record-property h3 {
    font-size: 18px;
    font-weight: 500;
  }
  .record-property p {
    font-size: 13px;
    color: var(--tn-muted);
  }
  .record-facts {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 20px;
  }
  .record-facts dt {
    font-size: 12px;
    color: var(--tn-muted);
    font-weight: 400;
  }
  .record-facts dd {
    margin: 4px 0 0;
    font-size: 14px;
  }
  .record-rooms {
    padding: 20px 0 0;
    list-style: none;
    border-top: 1px solid #eee;
    font-size: 14px;
  }
  .record-total {
    font-size: 32px;
    font-weight: 500;
    color: var(--tn-brand);
    margin: 20px 0 0;
  }
  .record-price-lines > div {
    display: flex;
    justify-content: space-between;
    gap: 16px;
    margin-top: 12px;
    font-size: 14px;
  }
  .record-price-lines dt {
    color: var(--tn-muted);
  }
  .record-price-lines dd {
    margin: 0;
  }
  .record-discount dd {
    color: #1c7c54;
    font-weight: 500;
  }
  .checkout-promotion {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 16px;
    font-size: 14px;
  }
  aside .guest-button {
    margin-top: 24px;
  }
  .record-browse {
    display: block;
    margin-top: 24px;
    font-size: 13px;
  }
  @media (max-width: 767px) {
    .record-grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .record-banner {
      flex-direction: column;
      align-items: flex-start;
      padding: 24px;
    }
    .record-property {
      flex-wrap: wrap;
    }
  }
  @media print {
    .no-print,
    .record-back {
      display: none;
    }
    .record-grid {
      display: block;
    }
    .record-banner,
    .guest-section {
      break-inside: avoid;
    }
  }
</style>
