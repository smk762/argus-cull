// A type the page names after a curator model builds on that model in `generated/curator.ts`, so a new
// one can't be written out by hand beside the schema. `wire.ts` checks that the derived types still fit.
import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/** Deliberately hand-written despite sharing a model's name, each with why. */
const HAND_WRITTEN: readonly string[] = [];

type Declaration = ts.InterfaceDeclaration | ts.TypeAliasDeclaration;

function declarations(source: string): Declaration[] {
  const file = ts.createSourceFile("types.ts", source, ts.ScriptTarget.Latest, true);
  return file.statements.filter((node): node is Declaration => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node));
}

/** Whether the declaration mentions `Wire.<its own name>` as a type, or extends it. A comment or a string does not count. */
function buildsOnModel(declaration: Declaration): boolean {
  const wanted = `Wire.${declaration.name.text}`;
  const visit = (node: ts.Node): boolean =>
    (ts.isTypeReferenceNode(node) && node.typeName.getText() === wanted) ||
    // `interface X extends Wire.X` names it as an expression, not a type reference.
    (ts.isExpressionWithTypeArguments(node) && node.expression.getText() === wanted) ||
    (ts.forEachChild(node, visit) ?? false);
  return visit(declaration);
}

function restated(source: string, models: ReadonlySet<string>): string[] {
  return declarations(source)
    .filter((declaration) => models.has(declaration.name.text) && !buildsOnModel(declaration))
    .map((declaration) => declaration.name.text);
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const models = new Set(declarations(read("./generated/curator.ts")).map((declaration) => declaration.name.text));

describe("wire types", () => {
  it("catches a model written out by hand", () => {
    const source = [
      "export interface CropBox { left: number }",
      "export type SetAge = { years: number }; // Wire.SetAge",
      "export type SceneTags = Wire.SceneLabel;",
      "export type SceneLabel = Override<Wire.SceneLabel, { conf: number }>;",
      "export interface Health { status: string }",
    ].join("\n");
    expect(restated(source, models)).toEqual(["CropBox", "SetAge", "SceneTags"]);
  });

  it("takes an interface that extends its own model, and not one that extends another", () => {
    const source = ["export interface CropBox extends Wire.CropBox { note: string }", "export interface SetAge extends Wire.CropBox { years: number }"].join("\n");
    expect(restated(source, models)).toEqual(["SetAge"]);
  });

  it("builds every type named after a curator model on that model", () => {
    expect(restated(read("./types.ts"), models).filter((name) => !HAND_WRITTEN.includes(name))).toEqual([]);
  });
});
