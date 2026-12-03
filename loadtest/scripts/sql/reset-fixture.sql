-- Delete the holds/bookings a contention run created, keeping the fixture
-- hotel/room so the next case can reuse it.
--
-- Children first: payments/transactions/ledger_entries/bookings reference each
-- other upward. Scoped to one fixture hotel id — never a shared marker.

DROP TEMPORARY TABLE IF EXISTS tmp_fixture_bookings;
CREATE TEMPORARY TABLE tmp_fixture_bookings (id CHAR(36) PRIMARY KEY, hold_id CHAR(36));

INSERT INTO tmp_fixture_bookings (id, hold_id)
SELECT id, hold_id FROM bookings WHERE hotel_id = '__HOTEL_ID__';

DELETE le FROM ledger_entries le
  JOIN tmp_fixture_bookings t ON t.id = le.booking_id;

DELETE le FROM ledger_entries le
  JOIN transactions tx ON tx.id = le.transaction_id
  JOIN tmp_fixture_bookings t ON t.id = tx.booking_id;

DELETE i FROM invoices i
  JOIN transactions tx ON tx.id = i.transaction_id
  JOIN tmp_fixture_bookings t ON t.id = tx.booking_id;

DELETE pi FROM payout_items pi
  JOIN transactions tx ON tx.id = pi.transaction_id
  JOIN tmp_fixture_bookings t ON t.id = tx.booking_id;

DELETE p FROM payouts p
  JOIN transactions tx ON tx.id = p.transaction_id
  JOIN tmp_fixture_bookings t ON t.id = tx.booking_id;

DELETE r FROM refunds r
  JOIN transactions tx ON tx.id = r.transaction_id
  JOIN tmp_fixture_bookings t ON t.id = tx.booking_id;

DELETE p FROM payments p
  JOIN transactions tx ON tx.id = p.transaction_id
  JOIN tmp_fixture_bookings t ON t.id = tx.booking_id;

DELETE tx FROM transactions tx
  JOIN tmp_fixture_bookings t ON t.id = tx.booking_id;

DELETE r FROM reviews r
  JOIN tmp_fixture_bookings t ON t.id = r.booking_id;

DELETE pr FROM promotion_redemptions pr
  JOIN tmp_fixture_bookings t ON t.id = pr.booking_id;

DELETE c FROM conversations c
  JOIN tmp_fixture_bookings t ON t.id = c.booking_id;

DELETE n FROM notifications n
  JOIN tmp_fixture_bookings t
    ON n.related_entity_type = 'booking' AND n.related_entity_id = t.id;

DELETE br FROM booking_rooms br
  JOIN tmp_fixture_bookings t ON t.id = br.booking_id;

DELETE b FROM bookings b
  JOIN tmp_fixture_bookings t ON t.id = b.id;

DELETE hr FROM hold_rooms hr
  JOIN holds h ON h.id = hr.hold_id
  WHERE h.hotel_id = '__HOTEL_ID__';

DELETE h FROM holds h WHERE h.hotel_id = '__HOTEL_ID__';

DROP TEMPORARY TABLE IF EXISTS tmp_fixture_bookings;

-- Reset the fixture's inventory counters for the next case.
UPDATE room_inventory
SET booked_rooms = 0,
    held_rooms = 0,
    total_rooms = __TOTAL_ROOMS__,
    status = 'open'
WHERE room_id = '__ROOM_ID__'
  AND date >= '__CHECK_IN__'
  AND date < '__CHECK_OUT__';

-- Re-create any night that was removed out of band.
INSERT IGNORE INTO room_inventory
  (room_id, date, total_rooms, booked_rooms, held_rooms, status, price_per_night, currency)
VALUES
__INVENTORY_ROWS__;
