const {
  listHotelStaff,
  addHotelStaff,
  updateHotelStaff,
  removeHotelStaff,
} = require('./services/hotel-staff.service');

const actor = (req) => ({ actorUserId: req.user?.id, requestId: req.id });

const listHotelStaffHandler = async (req, res) => {
  const data = await listHotelStaff(req.params.hotelId);
  res.status(200).json({ data });
};

const addHotelStaffHandler = async (req, res) => {
  const data = await addHotelStaff(req.params.hotelId, req.body, actor(req));
  res.status(201).json({ data });
};

const updateHotelStaffHandler = async (req, res) => {
  const data = await updateHotelStaff(req.params.hotelId, req.params.userId, req.body, actor(req));
  res.status(200).json({ data });
};

const removeHotelStaffHandler = async (req, res) => {
  const data = await removeHotelStaff(req.params.hotelId, req.params.userId, actor(req));
  res.status(200).json({ data });
};

module.exports = {
  listHotelStaffHandler,
  addHotelStaffHandler,
  updateHotelStaffHandler,
  removeHotelStaffHandler,
};
