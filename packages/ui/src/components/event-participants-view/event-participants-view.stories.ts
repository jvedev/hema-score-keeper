import type { ApiEvent, ApiEventParticipant } from "@hema/event-admin-api";
import "./event-participants-view";
import type { EventParticipantsView } from "./event-participants-view";

const event = {
  id: "evt-1",
  eventName: "HEMA Open 2026",
  tournaments: [
    { id: "trn-1", name: "Open Longsword" },
    { id: "trn-2", name: "Women's Sabre" },
  ],
} as unknown as ApiEvent;

const base = {
  eventId: "evt-1",
  preferences: { JUDGE: false, JURY: false, TABLE: false, OTHER: false },
  skills: { JUDGE: { self: null, assessed: null, suggestion: null }, JURY: { self: null, assessed: null, suggestion: null } },
  withdrawnAt: null,
  withdrawnBy: null,
  linkCode: "AbCdEfGh12345678",
  linkedAt: null,
  hasAccount: false,
  checkedInAt: null,
};

const participants: ApiEventParticipant[] = [
  {
    ...base,
    id: "p1",
    userId: "u1",
    user: { id: "u1", name: "Anna de Vries", username: "anna", clubId: "c1" },
    status: "CONFIRMED",
    isVolunteer: false,
    entries: [{ id: "e1", tournamentId: "trn-1", seed: null }],
  },
  {
    ...base,
    id: "p2",
    userId: "u2",
    user: { id: "u2", name: "Bram Jansen", username: "bram", clubId: null },
    status: "REGISTERED",
    isVolunteer: true,
    preferences: { JUDGE: true, JURY: false, TABLE: true, OTHER: false },
    entries: [{ id: "e2", tournamentId: "trn-2", seed: null }],
    skills: {
      JUDGE: {
        self: 2,
        assessed: null,
        suggestion: { level: 3, eventId: "evt-0", eventName: "Autumn Cup", eventDate: "2026-10-12", assessedAt: "2026-10-12T15:00:00.000Z" },
      },
      JURY: { self: 3, assessed: { level: 4, by: { id: "a", name: "Admin" }, at: "2026-12-01T10:00:00.000Z" }, suggestion: null },
    },
  },
  {
    ...base,
    id: "p3",
    userId: "u3",
    user: { id: "u3", name: "Cas Bakker", username: "cas", clubId: "c1" },
    status: "WITHDRAWN",
    isVolunteer: false,
    entries: [{ id: "e3", tournamentId: "trn-1", seed: null }],
    withdrawnAt: "2026-12-02T10:00:00.000Z",
    withdrawnBy: { id: "a", name: "Admin" },
  },
];

const meta = {
  title: "Components/EventParticipantsView",
  render: () => {
    const element = document.createElement("event-participants-view") as EventParticipantsView;
    element.clubs = [{ id: "c1", name: "Zwaard & Schild" }];
    element.linkBase = "http://localhost:5173/hema-score-keeper/competition";
    element.data = { event, participants, canChangeStatus: true };
    return element;
  },
};

export default meta;
export const Default = {};
