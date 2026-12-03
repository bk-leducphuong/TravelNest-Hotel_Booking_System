-- Create the isolated hotel/room/inventory a contention run uses.
-- Rendered by loadtest/lib/fixture-sql.mjs; every value is validated first.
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
