let realtimeServer;

function setRealtimeServer(server) {
  realtimeServer = server;
}

function notifyUser(userId, notification) {
  realtimeServer?.to(`user:${userId}`).emit('notification:new', notification);
}

function notifyAvailabilityChanged() {
  realtimeServer?.emit('availability:changed');
}

module.exports = { setRealtimeServer, notifyUser, notifyAvailabilityChanged };