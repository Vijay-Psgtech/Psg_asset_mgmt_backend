const Maintenance = require('../models/Maintenance');
const Ticket = require('../models/Ticket');
const User = require('../models/User');

async function findTicketRequester(record) {
  if (record.createdBy) {
    const creator = await User.findById(record.createdBy).select('_id active deletedAt');
    if (creator?.active && !creator.deletedAt) return creator;
  }
  return User.findOne({
    institution: record.institution,
    role: { $in: ['admin', 'superadmin'] },
    active: true,
    deletedAt: null,
  }).select('_id');
}

async function createTicketForMaintenance(record) {
  if (await Ticket.exists({ maintenanceRecord: record._id })) return false;
  const requester = await findTicketRequester(record);
  if (!requester) {
    throw new Error(`No active ticket requester exists for maintenance record ${record._id}`);
  }

  const ticket = new Ticket({
    institution: record.institution,
    maintenanceRecord: record._id,
    title: `Scheduled maintenance due: ${record.title}`,
    description: `Scheduled maintenance "${record.title}" is due${record.asset?.assetTag ? ` for asset ${record.asset.assetTag}` : ''}.`,
    category: 'Maintenance',
    priority: 'normal',
    requester: requester._id,
  });
  ticket.number = `TKT-${ticket._id.toString().toUpperCase()}`;

  try {
    await ticket.save();
    return true;
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
}

async function runMaintenanceTicketJob({ now = new Date() } = {}) {
  const dueRecords = await Maintenance.find({
    status: 'Scheduled',
    dueDate: { $lte: now },
  }).populate('asset', 'assetTag name');
  let created = 0;
  for (const record of dueRecords) {
    if (await createTicketForMaintenance(record)) created += 1;
  }
  return created;
}

module.exports = { runMaintenanceTicketJob };
