export function dayBalance({ goal, eaten, burned }) {
  return Math.max((goal || 0) - (eaten || 0) + (burned || 0), 0);
}
