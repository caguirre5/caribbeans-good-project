function eventAudienceAllows(event, uid) {
  if (!event) return false;
  const audience = event.audience;
  return audience == null || audience.mode === 'all' ||
    (audience.mode === 'invited' && Array.isArray(audience.userIds) && audience.userIds.includes(uid));
}

module.exports = { eventAudienceAllows };
