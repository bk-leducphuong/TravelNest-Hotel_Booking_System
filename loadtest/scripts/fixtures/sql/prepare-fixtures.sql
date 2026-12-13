-- Create the isolated hotel/room/inventory a contention run uses.
-- Rendered by loadtest/lib/fixtures/fixture-sql.mjs; every value is validated first.
-- The marker in the hotel name is what cleanup checks before deleting anything.

INSERT INTO hotels
  (id, name, description, address, latitude, longitude, hotel_class, status, created_at, updated_at)
VALUES
  ('__HOTEL_ID__', '__MARKER__', 'Load-test fixture. Safe to delete.', 'loadtest', 0.0000000, 0.0000000, 3, 'active', NOW(), NOW());

INSERT INTO rooms
  (id, hotel_id, room_name, max_guests, room_size, room_type, bed_type, quantity, status)
VALUES
  ('__ROOM_ID__', '__HOTEL_ID__', 'Load-test fixture room', 2, 20, 'double', 'double', __TOTAL_ROOMS__, 'active');

INSERT INTO room_inventory
  (room_id, date, total_rooms, booked_rooms, held_rooms, status, price_per_night, currency)
VALUES
__INVENTORY_ROWS__;

-- A 100% refundable rule with no deadline. Booking creation snapshots this rule,
-- so the paid-cancellation suite has a real policy instead of `manual_review`.
INSERT INTO hotel_cancellation_rules
  (id, hotel_id, room_id, is_refundable, free_cancellation_until_hours_before_checkin,
   refund_percent_before_deadline, refund_percent_after_deadline, cancellation_fee_type,
   payment_policy, is_active, created_at, updated_at)
VALUES
  ('__RULE_ID__', '__HOTEL_ID__', '__ROOM_ID__', 1, NULL, 100.00, 100.00, 'none',
   'prepay', 1, NOW(), NOW());
