import type { ApiEvent, ApiEventRole } from "@hema/event-admin-api";
import "./event-roles-view";
import type { EventRolesView } from "./event-roles-view";

const event = {
  id: "evt-1",
  eventName: "HEMA Open 2026",
  tournaments: [
    { id: "trn-1", name: "Open Longsword" },
    { id: "trn-2", name: "Women's Sabre" },
  ],
} as unknown as ApiEvent;

const base = { eventId: "evt-1", addedBy: { id: "a", name: "Admin" }, createdAt: "2026-12-20T10:00:00.000Z" };

const roles: ApiEventRole[] = [
  { ...base, id: "r1", role: "HEAD_REFEREE", user: { id: "u1", name: "Anna de Vries", username: "anna" }, tournament: { id: "trn-1", name: "Open Longsword" } },
  { ...base, id: "r2", role: "HEAD_REFEREE", user: { id: "u2", name: "Bram Jansen", username: "bram" }, tournament: null },
  { ...base, id: "r3", role: "CHECK_IN_DESK", user: { id: "u3", name: "Cas Bakker", username: "cas" }, tournament: null },
];

const meta = {
  title: "Components/EventRolesView",
  render: () => {
    const element = document.createElement("event-roles-view") as EventRolesView;
    element.data = {
      event,
      roles,
      candidates: [
        { id: "u1", name: "Anna de Vries", username: "anna", isEventAdmin: false },
        { id: "u2", name: "Bram Jansen", username: "bram", isEventAdmin: true },
        { id: "u3", name: "Cas Bakker", username: "cas", isEventAdmin: false },
      ],
      canEdit: true,
    };
    return element;
  },
};

export default meta;
export const Default = {};
