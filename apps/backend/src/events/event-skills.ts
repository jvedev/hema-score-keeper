import type { ApiParticipantSkill, ApiParticipantSkills, ParticipantSkillName } from "../api-types.js";
import type { DbExecutor } from "../db.js";
import { HttpError, requireString } from "../http.js";
import { generateId } from "../read-model.js";

export const PARTICIPANT_SKILL_NAMES: readonly ParticipantSkillName[] = ["JUDGE", "JURY"];

export interface SkillLevelChange {
  skillName: ParticipantSkillName;
  /** `null` removes the level. */
  skillLevel: number | null;
}

/**
 * Parses a list of JUDGE/JURY skill levels (`assessedSkills` of a participant, or the body of `PUT /me/skills`).
 * A level is a whole number above 0, or `null` to remove it; each skill name may appear once.
 */
export function parseSkillLevelChanges(value: unknown, label: string): SkillLevelChange[] {
  if (!Array.isArray(value)) throw new HttpError(400, `${label} must be a list.`);
  const seen = new Set<string>();
  return value.map((item) => {
    if (typeof item !== "object" || item === null) throw new HttpError(400, `Each of ${label} must be an object.`);
    const skill = item as { skillName?: unknown; skillLevel?: unknown };
    const skillName = requireString(skill.skillName, "Skill name");
    if (!PARTICIPANT_SKILL_NAMES.includes(skillName as ParticipantSkillName)) {
      throw new HttpError(400, `Skill "${skillName}" must be one of ${PARTICIPANT_SKILL_NAMES.join(", ")}.`);
    }
    if (seen.has(skillName)) throw new HttpError(400, `Skill "${skillName}" is listed twice.`);
    seen.add(skillName);
    const level = skill.skillLevel;
    if (level !== null && (typeof level !== "number" || !Number.isInteger(level) || level < 1)) {
      throw new HttpError(400, "Skill level must be a whole number of at least 1, or null.");
    }
    return { skillName: skillName as ParticipantSkillName, skillLevel: level };
  });
}

/** Sets or removes this Event's assessed levels of one participant, recording who assessed and when. */
export async function applyAssessedSkills(
  executor: DbExecutor,
  eventParticipantId: string,
  changes: readonly SkillLevelChange[],
  assessedByUserId: string,
  assessedAt: string,
): Promise<void> {
  for (const { skillName, skillLevel } of changes) {
    await executor
      .deleteFrom("EventSkillAssessment")
      .where("eventParticipantId", "=", eventParticipantId)
      .where("skillName", "=", skillName)
      .execute();
    if (skillLevel === null) continue;
    await executor
      .insertInto("EventSkillAssessment")
      .values({ id: generateId(), eventParticipantId, skillName, skillLevel, assessedByUserId, assessedAt })
      .execute();
  }
}

/** The person's self-assessed JUDGE/JURY levels (their `Skill` rows), JUDGE first. */
export async function loadSelfAssessedSkills(executor: DbExecutor, userId: string): Promise<Array<{ skillName: ParticipantSkillName; skillLevel: number }>> {
  const rows = await executor
    .selectFrom("Skill")
    .select(["skillName", "skillLevel"])
    .where("userId", "=", userId)
    .where("skillName", "in", [...PARTICIPANT_SKILL_NAMES])
    .execute();
  return PARTICIPANT_SKILL_NAMES.flatMap((skillName) => {
    const levels = rows.filter((row) => row.skillName === skillName).map((row) => row.skillLevel);
    return levels.length === 0 ? [] : [{ skillName, skillLevel: Math.max(...levels) }];
  });
}

/** Replaces the person's self-assessed JUDGE/JURY `Skill` rows with the given levels; other skills stay. */
export async function replaceSelfAssessedSkills(executor: DbExecutor, userId: string, levels: readonly SkillLevelChange[]): Promise<void> {
  await executor.deleteFrom("Skill").where("userId", "=", userId).where("skillName", "in", [...PARTICIPANT_SKILL_NAMES]).execute();
  for (const { skillName, skillLevel } of levels) {
    if (skillLevel === null) continue;
    await executor.insertInto("Skill").values({ id: generateId(), userId, skillName, skillLevel }).execute();
  }
}

/**
 * The skills of the given participants of one Event, as that Event's admins see them (spec 2026-12-08 section 3.7):
 * the self-assessed level, this Event's assessed level, and — when this Event has none for the skill — a suggestion:
 * the person's latest assessment in another Event, by Event date (undated last), then assessment time.
 */
export async function loadParticipantSkills(
  executor: DbExecutor,
  eventId: string,
  participants: ReadonlyArray<{ id: string; userId: string }>,
): Promise<Map<string, ApiParticipantSkills>> {
  const result = new Map<string, ApiParticipantSkills>();
  if (participants.length === 0) return result;
  const userIds = [...new Set(participants.map((participant) => participant.userId))];

  const selfRows = await executor
    .selectFrom("Skill")
    .select(["userId", "skillName", "skillLevel"])
    .where("userId", "in", userIds)
    .where("skillName", "in", [...PARTICIPANT_SKILL_NAMES])
    .execute();
  const assessmentRows = await executor
    .selectFrom("EventSkillAssessment")
    .innerJoin("EventParticipant", "EventParticipant.id", "EventSkillAssessment.eventParticipantId")
    .innerJoin("Event", "Event.id", "EventParticipant.eventId")
    .leftJoin("User as AssessedBy", "AssessedBy.id", "EventSkillAssessment.assessedByUserId")
    .select([
      "EventSkillAssessment.skillName as skillName",
      "EventSkillAssessment.skillLevel as skillLevel",
      "EventSkillAssessment.assessedAt as assessedAt",
      "EventParticipant.userId as userId",
      "Event.id as eventId",
      "Event.eventName as eventName",
      "Event.date as eventDate",
      "AssessedBy.id as assessedById",
      "AssessedBy.name as assessedByName",
    ])
    .where("EventParticipant.userId", "in", userIds)
    .execute();
  // Latest first: by Event date (undated Events last), then by assessment time.
  const latestFirst = [...assessmentRows].sort((a, b) => {
    if (a.eventDate !== b.eventDate) {
      if (a.eventDate === null) return 1;
      if (b.eventDate === null) return -1;
      return a.eventDate < b.eventDate ? 1 : -1;
    }
    return a.assessedAt === b.assessedAt ? 0 : a.assessedAt < b.assessedAt ? 1 : -1;
  });

  for (const participant of participants) {
    const skill = (skillName: ParticipantSkillName): ApiParticipantSkill => {
      const selfLevels = selfRows
        .filter((row) => row.userId === participant.userId && row.skillName === skillName)
        .map((row) => row.skillLevel);
      const mine = latestFirst.filter((row) => row.userId === participant.userId && row.skillName === skillName);
      const here = mine.find((row) => row.eventId === eventId);
      const elsewhere = here ? undefined : mine.find((row) => row.eventId !== eventId);
      return {
        self: selfLevels.length === 0 ? null : Math.max(...selfLevels),
        assessed: here
          ? {
              level: here.skillLevel,
              by: here.assessedById && here.assessedByName !== null ? { id: here.assessedById, name: here.assessedByName } : null,
              at: here.assessedAt,
            }
          : null,
        suggestion: elsewhere
          ? {
              level: elsewhere.skillLevel,
              eventId: elsewhere.eventId,
              eventName: elsewhere.eventName,
              eventDate: elsewhere.eventDate,
              assessedAt: elsewhere.assessedAt,
            }
          : null,
      };
    };
    result.set(participant.id, { JUDGE: skill("JUDGE"), JURY: skill("JURY") });
  }
  return result;
}
