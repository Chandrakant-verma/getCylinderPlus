const hiddenStatuses = ["preparing", "inventoryRejected"];
module.exports = { hiddenStatuses, visible: { $nin: hiddenStatuses } };
