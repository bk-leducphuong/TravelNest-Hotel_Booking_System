const { escapeHtml, renderLayout } = require('./email-layout');
const { buildEmail } = require('./email-builder');

/**
 * Vietnamese notification content. Mirrors the keys in `en.js`.
 */
module.exports = {
  'booking.new.property': {
    title: (v) => `Đặt phòng mới #${v.bookingCode}`,
    message: (v) =>
      `Bạn vừa nhận được đặt phòng mới từ ${v.guestName || 'một khách'} cho ${v.numberOfGuests} khách, nhận phòng ngày ${v.checkInDate}.`,
    actionLabel: 'Xem đặt phòng',
  },
  'booking.confirmed.guest': {
    title: (v) => `Đặt phòng đã xác nhận - ${v.bookingCode}`,
    message: (v) =>
      `Đặt phòng của bạn tại ${v.hotelName} đã được xác nhận. Nhận phòng: ${v.checkInDate}, trả phòng: ${v.checkOutDate}.`,
    actionLabel: 'Xem chi tiết',
  },
  'booking.cancelled.guest': {
    title: (v) => `Đặt phòng đã hủy - ${v.bookingCode}`,
    message: (v) =>
      `Đặt phòng #${v.bookingCode} đã bị hủy. ${v.reason || 'Khoản hoàn tiền sẽ được xử lý nếu áp dụng.'}`,
    actionLabel: 'Xem chi tiết',
  },
  'booking.cancelled.property': {
    title: (v) => `Đặt phòng đã hủy - ${v.bookingCode}`,
    message: (v) =>
      `Đặt phòng #${v.bookingCode} đã bị hủy.${v.reason ? ` Lý do: ${v.reason}` : ''}`,
    actionLabel: 'Xem đặt phòng',
  },
  'booking.completed.guest': {
    title: (v) => `Kỳ nghỉ đã hoàn tất - ${v.bookingCode}`,
    message: (v) =>
      `Cảm ơn bạn đã lưu trú tại ${v.hotelName}! Chúng tôi hy vọng bạn đã có kỳ nghỉ vui vẻ.${v.reviewEligible === false ? '' : ' Hãy chia sẻ đánh giá của bạn.'}`,
    actionLabel: (v) => (v.reviewEligible === false ? 'Xem đặt phòng' : 'Viết đánh giá'),
  },
  'booking.status_update.guest': {
    title: (v) => `Cập nhật trạng thái đặt phòng - ${v.bookingCode}`,
    message: (v) => `Trạng thái đặt phòng của bạn đã đổi từ ${v.oldStatus} sang ${v.newStatus}.`,
    actionLabel: 'Xem đặt phòng',
  },
  'booking.expired.guest': {
    title: (v) => `Đặt phòng đã hết hạn - ${v.bookingCode}`,
    message: (v) =>
      `Đặt phòng ${v.bookingCode} đã hết hạn vì chưa thanh toán trước ${v.paymentDueAt}. Bạn chưa bị trừ tiền.`,
    actionLabel: 'Xem đặt phòng',
  },

  'payment.success.guest': {
    title: () => 'Thanh toán thành công',
    message: (v) =>
      `Thanh toán ${v.amount} của bạn đã được xử lý thành công. Mã đặt phòng: ${v.bookingCode}.`,
    actionLabel: 'Xem biên nhận',
  },
  'payment.failed.guest': {
    title: () => 'Thanh toán thất bại',
    message: (v) =>
      `Thanh toán của bạn không thể được xử lý. ${v.reason || 'Vui lòng kiểm tra phương thức thanh toán và thử lại.'}`,
    actionLabel: 'Thử thanh toán lại',
  },
  'payment.refund.guest': {
    title: () => 'Đã xử lý hoàn tiền',
    message: (v) =>
      `Khoản hoàn tiền ${v.amount} cho đặt phòng ${v.bookingCode} đã được xử lý. Có thể mất 5-10 ngày làm việc để hiển thị trong tài khoản của bạn.`,
    actionLabel: 'Xem chi tiết',
  },
  'refund.failed.property': {
    title: () => 'Hoàn tiền cần xử lý',
    message: (v) =>
      `Không thể hoàn tất khoản hoàn tiền ${v.amount} cho đặt phòng ${v.bookingCode}.${v.reason ? ` Lý do: ${v.reason}` : ''}`,
    actionLabel: 'Xem hoàn tiền',
  },
  'refund.failed.guest': {
    title: () => 'Không thể hoàn tất hoàn tiền',
    message: (v) =>
      `Chúng tôi không thể hoàn tất khoản hoàn tiền ${v.amount} cho đặt phòng ${v.bookingCode}. Đội ngũ của chúng tôi đã được thông báo.`,
    actionLabel: 'Xem chi tiết',
  },

  'payout.completed.property': {
    title: () => 'Đã chuyển khoản thanh toán',
    message: (v) => `Khoản thanh toán ${v.amount} đã được chuyển thành công vào tài khoản của bạn.`,
    actionLabel: 'Xem khoản thanh toán',
  },
  'payout.failed.property': {
    title: () => 'Chuyển khoản thanh toán thất bại',
    message: (v) =>
      `Khoản thanh toán ${v.amount} không thể được xử lý. ${v.reason || 'Vui lòng kiểm tra thông tin tài khoản của bạn.'}`,
    actionLabel: 'Cập nhật thông tin thanh toán',
  },

  'review.new.property': {
    title: () => 'Đánh giá mới',
    message: (v) =>
      `${v.reviewerName || 'Một khách'} đã đánh giá kỳ nghỉ ${v.rating}/10.${v.reviewText ? ` "${v.reviewText}"` : ''}`,
    actionLabel: 'Xem & phản hồi',
  },
  'review.response.guest': {
    title: (v) => `${v.hotelName} đã phản hồi đánh giá của bạn`,
    message: (v) =>
      `Cơ sở lưu trú đã phản hồi đánh giá của bạn.${v.responseText ? ` "${v.responseText}"` : ''}`,
    actionLabel: 'Xem phản hồi',
  },

  'message.new.any': {
    title: (v) => `Tin nhắn mới từ ${v.senderName}`,
    message: (v) => v.messagePreview,
    actionLabel: 'Trả lời',
  },
  'system.alert.any': {
    title: (v) => v.title || 'Thông báo hệ thống',
    message: (v) => v.message,
    actionLabel: (v) => v.actionLabel || null,
  },
  'promotion.any': {
    title: (v) => v.title,
    message: (v) => v.message,
    actionLabel: (v) => v.actionLabel || 'Tìm hiểu thêm',
  },
  'account.update.guest': {
    title: () => 'Tài khoản đã cập nhật',
    message: (v) => v.message,
    actionLabel: 'Xem cài đặt',
  },

  'reminder.check_in.guest': {
    title: (v) => `Kỳ nghỉ tại ${v.hotelName} sắp bắt đầu`,
    message: (v) =>
      `Đặt phòng ${v.bookingCode} của bạn bắt đầu vào ${v.checkInDate}. Chúng tôi mong được đón tiếp bạn.`,
    actionLabel: 'Xem đặt phòng',
  },
  'reminder.payment_due.guest': {
    title: (v) => `Sắp đến hạn thanh toán cho ${v.bookingCode}`,
    message: (v) =>
      `Đặt phòng ${v.bookingCode} sẽ hết hạn nếu chưa thanh toán trước ${v.paymentDueAt}.`,
    actionLabel: 'Hoàn tất thanh toán',
  },

  'cancellation.request.received.property': {
    title: (v) => `Yêu cầu hủy - ${v.bookingCode}`,
    message: (v) =>
      `Khách đã yêu cầu hủy đặt phòng ${v.bookingCode} (yêu cầu ${v.requestId}). Đặt phòng chưa bị hủy.`,
    actionLabel: 'Xem yêu cầu',
  },
  'cancellation.request.decided.guest': {
    title: (v) => `Yêu cầu hủy ${v.outcome} - ${v.bookingCode}`,
    message: (v) =>
      `Cơ sở lưu trú đã ${v.outcome} yêu cầu hủy đặt phòng ${v.bookingCode} của bạn.${v.reason ? ` Lý do: ${v.reason}` : ''}`,
    actionLabel: 'Xem đặt phòng',
  },

  email: {
    'booking.new.property': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Đặt phòng mới ${v.bookingCode}`,
        heading: 'Bạn có đặt phòng mới',
        paragraphs: [
          `Bạn vừa nhận được đặt phòng mới từ ${v.guestName || 'một khách'} cho ${v.numberOfGuests} khách.`,
        ],
        details: [
          { label: 'Mã đặt phòng', value: v.bookingCode },
          { label: 'Nhận phòng', value: v.checkInDate },
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem đặt phòng',
      }),

    'booking.cancelled.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Đặt phòng đã hủy - ${v.bookingCode}`,
        heading: 'Đặt phòng của bạn đã bị hủy',
        paragraphs: [
          `Đặt phòng #${v.bookingCode} đã bị hủy.`,
          v.reason || 'Khoản hoàn tiền sẽ được xử lý nếu áp dụng.',
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem đặt phòng',
      }),

    'booking.cancelled.property': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Đặt phòng đã hủy - ${v.bookingCode}`,
        heading: 'Một đặt phòng đã bị hủy',
        paragraphs: [
          `Đặt phòng #${v.bookingCode} đã bị hủy.`,
          v.reason ? `Lý do: ${v.reason}` : null,
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem đặt phòng',
      }),

    'booking.completed.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Kỳ nghỉ tại ${v.hotelName} thế nào?`,
        heading: 'Chúng tôi hy vọng bạn đã có kỳ nghỉ vui vẻ',
        paragraphs: [
          `Cảm ơn bạn đã lưu trú tại ${v.hotelName}.`,
          v.reviewEligible === false
            ? 'Đánh giá của bạn đã được ghi nhận.'
            : 'Hãy chia sẻ đánh giá về kỳ nghỉ của bạn.',
        ],
        actionUrl: f.actionUrl,
        actionLabel: v.reviewEligible === false ? 'Xem đặt phòng' : 'Viết đánh giá',
      }),

    'booking.expired.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Đặt phòng đã hết hạn - ${v.bookingCode}`,
        heading: 'Đặt phòng của bạn đã hết hạn',
        paragraphs: [
          `Đặt phòng ${v.bookingCode} đã hết hạn vì chưa thanh toán trước ${v.paymentDueAt}.`,
          'Bạn chưa bị trừ tiền.',
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem đặt phòng',
      }),

    'payment.refund.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Đã xử lý hoàn tiền - ${v.bookingCode}`,
        heading: 'Khoản hoàn tiền của bạn đã được xử lý',
        paragraphs: [
          `Khoản hoàn tiền ${v.amount} cho đặt phòng ${v.bookingCode} đã được xử lý.`,
          'Có thể mất 5-10 ngày làm việc để hiển thị trong tài khoản của bạn.',
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem chi tiết',
      }),

    'refund.failed.property': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Hoàn tiền cần xử lý - ${v.bookingCode}`,
        heading: 'Không thể hoàn tất khoản hoàn tiền',
        paragraphs: [
          `Khoản hoàn tiền ${v.amount} cho đặt phòng ${v.bookingCode} không thể hoàn tất.`,
          v.reason ? `Lý do: ${v.reason}` : null,
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem hoàn tiền',
      }),

    'payout.completed.property': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: 'Đã chuyển khoản thanh toán',
        heading: 'Khoản thanh toán đã được gửi',
        paragraphs: [
          `Khoản thanh toán ${v.amount} đã được chuyển thành công vào tài khoản của bạn.`,
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem khoản thanh toán',
      }),

    'payout.failed.property': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: 'Chuyển khoản thanh toán thất bại',
        heading: 'Không thể xử lý khoản thanh toán',
        paragraphs: [
          `Khoản thanh toán ${v.amount} không thể được xử lý.`,
          v.reason || 'Vui lòng kiểm tra thông tin tài khoản của bạn.',
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Cập nhật thông tin thanh toán',
      }),

    'review.new.property': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Đánh giá mới - ${v.rating}/10`,
        heading: 'Bạn có đánh giá mới',
        paragraphs: [
          `${v.reviewerName || 'Một khách'} đã đánh giá kỳ nghỉ ${v.rating}/10.`,
          v.reviewText ? `"${v.reviewText}"` : null,
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem và phản hồi',
      }),

    'review.response.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `${v.hotelName} đã phản hồi đánh giá của bạn`,
        heading: 'Cơ sở lưu trú đã phản hồi đánh giá của bạn',
        paragraphs: [v.responseText ? `"${v.responseText}"` : 'Mở mục đánh giá để đọc phản hồi.'],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem phản hồi',
      }),

    'reminder.check_in.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Kỳ nghỉ tại ${v.hotelName} sắp bắt đầu`,
        heading: 'Nhắc nhở nhận phòng',
        paragraphs: [`Đặt phòng ${v.bookingCode} của bạn bắt đầu vào ${v.checkInDate}.`],
        details: [
          { label: 'Mã đặt phòng', value: v.bookingCode },
          { label: 'Nhận phòng', value: v.checkInDate },
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem đặt phòng',
      }),

    'reminder.payment_due.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Sắp đến hạn thanh toán cho ${v.bookingCode}`,
        heading: 'Hoàn tất thanh toán của bạn',
        paragraphs: [
          `Đặt phòng ${v.bookingCode} sẽ hết hạn nếu chưa thanh toán trước ${v.paymentDueAt}.`,
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Hoàn tất thanh toán',
      }),

    'cancellation.request.received.property': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Yêu cầu hủy - ${v.bookingCode}`,
        heading: 'Khách đã yêu cầu hủy',
        paragraphs: [`Khách đã yêu cầu hủy đặt phòng ${v.bookingCode}.`, 'Đặt phòng chưa bị hủy.'],
        details: [
          { label: 'Mã đặt phòng', value: v.bookingCode },
          { label: 'Mã yêu cầu', value: v.requestId },
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem yêu cầu',
      }),

    'cancellation.request.decided.guest': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: `Yêu cầu hủy ${v.outcome} - ${v.bookingCode}`,
        heading: 'Yêu cầu hủy của bạn đã được xem xét',
        paragraphs: [
          `Cơ sở lưu trú đã ${v.outcome} yêu cầu hủy đặt phòng ${v.bookingCode} của bạn.`,
          v.reason ? `Lý do: ${v.reason}` : null,
        ],
        actionUrl: f.actionUrl,
        actionLabel: 'Xem đặt phòng',
      }),

    'promotion.any': (v, f) =>
      buildEmail({
        locale: 'vi',
        subject: v.title,
        heading: v.title,
        paragraphs: [v.message],
        actionUrl: f.actionUrl,
        actionLabel: v.actionLabel || 'Tìm hiểu thêm',
      }),

    'booking.confirmed.guest': (v, f) => {
      const bookingCode = escapeHtml(v.bookingCode);
      const hotelName = escapeHtml(v.hotelName);
      const roomType = escapeHtml(v.roomType);
      const checkIn = escapeHtml(v.checkInDate);
      const checkOut = escapeHtml(v.checkOutDate);
      const guests = escapeHtml(v.numberOfGuests);
      const total = escapeHtml(v.amount);
      const buyerName = escapeHtml(v.buyerName || 'Quý khách');
      const url = `${f.clientHost}/bookings/${encodeURIComponent(v.bookingCode)}`;

      const subject = `Xác nhận đặt phòng - ${v.bookingCode}`;
      const html = renderLayout({
        locale: 'vi',
        brandColor: '#003580',
        heading: 'Cảm ơn bạn đã đặt phòng',
        bodyHtml: `
        <h1 style="color: #003580;">Cảm ơn bạn đã đặt phòng!</h1>
        <p>Kính gửi ${buyerName},</p>
        <p>Cảm ơn bạn đã lựa chọn khách sạn của chúng tôi. Đặt phòng của bạn đã được xác nhận.</p>
        <div style="background-color: #f8f9fa; border-radius: 8px; padding: 25px; margin: 20px 0;">
          <p><strong>Mã đặt phòng:</strong> ${bookingCode}</p>
          <p><strong>Khách sạn:</strong> ${hotelName}</p>
          <p><strong>Loại phòng:</strong> ${roomType}</p>
          <p><strong>Nhận phòng:</strong> ${checkIn}</p>
          <p><strong>Trả phòng:</strong> ${checkOut}</p>
          <p><strong>Số khách:</strong> ${guests}</p>
        </div>
        <p><strong>Tổng tiền:</strong> ${total}</p>
        <p><a href="${escapeHtml(url)}" style="display: inline-block; padding: 12px 30px; background-color: #003580; color: white; text-decoration: none; border-radius: 4px;">Xem chi tiết đặt phòng</a></p>`,
      });

      const text = [
        `Kính gửi ${v.buyerName || 'Quý khách'},`,
        '',
        'Cảm ơn bạn đã đặt phòng. Đặt phòng của bạn đã được xác nhận.',
        `Mã đặt phòng: ${v.bookingCode}`,
        `Khách sạn: ${v.hotelName}`,
        `Loại phòng: ${v.roomType}`,
        `Nhận phòng: ${v.checkInDate}`,
        `Trả phòng: ${v.checkOutDate}`,
        `Số khách: ${v.numberOfGuests}`,
        `Tổng tiền: ${v.amount}`,
        '',
        `Xem đặt phòng: ${url}`,
      ].join('\n');

      return { subject, html, text };
    },

    'payment.failed.guest': (v, f) => {
      const buyerName = escapeHtml(v.buyerName || 'Quý khách');
      const bookingCode = escapeHtml(v.bookingCode || '');
      const failureMessage = escapeHtml(
        v.failureMessage || v.reason || 'Thanh toán không thành công. Vui lòng thử lại.'
      );
      const retryUrl = `${f.clientHost}/bookings/${encodeURIComponent(v.bookingCode || '')}`;

      const subject = 'Thanh toán thất bại - Cần xử lý';
      const html = renderLayout({
        locale: 'vi',
        brandColor: '#dc3545',
        heading: 'Thanh toán thất bại',
        footer: `© ${new Date().getFullYear()} Trestay`,
        bodyHtml: `
        <h1>Thanh toán thất bại</h1>
        <p>Kính gửi ${buyerName},</p>
        <p>Rất tiếc, thanh toán của bạn không thể được xử lý.</p>
        ${bookingCode ? `<p><strong>Mã đặt phòng:</strong> ${bookingCode}</p>` : ''}
        <div style="background-color: #f8d7da; border: 1px solid #f5c6cb; border-radius: 4px; padding: 15px; margin: 20px 0; color: #721c24;"><strong>Lỗi:</strong> ${failureMessage}</div>
        <p><a href="${escapeHtml(retryUrl)}" style="display: inline-block; padding: 12px 30px; background-color: #003580; color: white; text-decoration: none; border-radius: 4px;">Thử lại</a></p>`,
      });

      const text = [
        `Kính gửi ${v.buyerName || 'Quý khách'},`,
        '',
        'Thanh toán của bạn không thể được xử lý.',
        v.bookingCode ? `Mã đặt phòng: ${v.bookingCode}` : null,
        `Lỗi: ${v.failureMessage || v.reason || 'Thanh toán không thành công. Vui lòng thử lại.'}`,
        '',
        `Thử lại: ${retryUrl}`,
      ]
        .filter(Boolean)
        .join('\n');

      return { subject, html, text };
    },
  },
};
