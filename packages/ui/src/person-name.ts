interface NamedPerson {
  name?: string;
  username: string;
}

/** The name people know somebody by. The username is only for signing in; it stands in when there is no name. */
export function personName(person: NamedPerson): string {
  return person.name || person.username;
}

/**
 * The person a typed name means: whoever has it as username (unique), otherwise the only one with that name. When
 * several people share the name nobody is guessed.
 */
export function findPerson<T extends NamedPerson>(people: readonly T[], text: string): T | undefined {
  const same = (value: string) => value.localeCompare(text, undefined, { sensitivity: "accent" }) === 0;
  const byUsername = people.find((person) => same(person.username));
  if (byUsername) return byUsername;
  const byName = people.filter((person) => same(personName(person)));
  return byName.length === 1 ? byName[0] : undefined;
}

/** What to offer in a list to type from, so that `findPerson` finds this person again. */
export function personLabel(people: readonly NamedPerson[], person: NamedPerson): string {
  return findPerson(people, personName(person)) === person ? personName(person) : person.username;
}
