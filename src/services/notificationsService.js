// Web / unavailable platform — all no-ops
export async function registerForPushAsync() { return null; }
export function setNotificationHandler() {}
export function addNotificationResponseListener() { return { remove: () => {} }; }
export async function getLastNotificationResponseAsync() { return null; }
export async function scheduleDay3Reminder() { return false; }
export async function cancelDay3Reminder() {}
