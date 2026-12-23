import { describe, expect, it } from "vitest";
import { findPerson, personLabel, personName } from "./person-name.js";

const iris = { name: "Iris de Vries", username: "iris" };
const ann = { name: "Ann Smith", username: "Ann Smith" };
const otherAnn = { name: "Ann Smith", username: "Ann Smith 2" };
const jan = { name: "Jan Bos", username: "jan1" };
const otherJan = { name: "Jan Bos", username: "jan2" };
const people = [iris, ann, otherAnn, jan, otherJan];

describe("person names", () => {
  it("shows the name, and the username only without one", () => {
    expect(personName(iris)).toBe("Iris de Vries");
    expect(personName({ name: "", username: "iris" })).toBe("iris");
  });

  it("finds a person with an account by name or username", () => {
    expect(findPerson(people, "iris de vries")).toBe(iris);
    expect(findPerson(people, "iris")).toBe(iris);
    expect(findPerson(people, "Nobody")).toBeUndefined();
  });

  it("does not guess between people with the same name", () => {
    expect(findPerson(people, "Jan Bos")).toBeUndefined();
    expect(people.map((person) => personLabel(people, person))).toEqual(["Iris de Vries", "Ann Smith", "Ann Smith 2", "jan1", "jan2"]);
  });
});
