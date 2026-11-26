export const imageRoles = { question: "题面", work: "我的作答", solution: "解析" };
export function imageRole(roles, id) {
  const role = roles?.[id];
  return Object.hasOwn(imageRoles, role) ? role : "question";
}

export function cleanImageRoles(roles) {
  if (!roles || typeof roles !== "object" || Array.isArray(roles)) return {};
  return Object.fromEntries(Object.entries(roles).filter(([id, role]) =>
    id && Object.hasOwn(imageRoles, role)));
}
