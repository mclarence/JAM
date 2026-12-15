import { describe, expect, it } from "vitest";
import { AttrType, DefaultType, type ObjectTypeAttribute } from "@/api/types";
import { allFieldsClause, aqlAttr, aqlString, buildAssetsQuery, listFilterAttributes, listFilterToAql, parseListFilter, SEARCH_KEY, selectedKeysToAql } from "./aql";

describe("asset reference searches", () => {
  const references: ObjectTypeAttribute[] = [
    { id: "employee", name: "Assigned to Employee", type: AttrType.ObjectReference },
    { id: "student", name: "Assigned to Student", type: AttrType.ObjectReference },
  ];

  it.each(references)("searches $name by partial label or exact key", (attr) => {
    for (const term of ["Alex", "ST-42"]) {
      const query = buildAssetsQuery({ objectTypeId: "1", search: ` ${term} `, searchField: attr.id, attributes: references });
      expect(query.where).toBe(`objectTypeId = 1 AND ("${attr.name}" = "${term}" OR "${attr.name}".label LIKE "${term}")`);
      expect(query.full).toBe(`${query.where} ORDER BY Key ASC`);
    }
  });

  it("includes all visible references after the text-field limit", () => {
    const text: ObjectTypeAttribute[] = Array.from({ length: 21 }, (_, i) => ({
      id: `text-${i}`, name: `Text ${i}`, type: AttrType.Default, defaultType: { id: DefaultType.Text, name: "Text" },
    }));
    const clause = allFieldsClause("Alex", [...text, ...references,
      { id: "hidden", name: "Hidden owner", type: AttrType.ObjectReference, hidden: true },
      { id: "notes", name: "Notes", type: AttrType.Default, defaultType: { id: DefaultType.Textarea, name: "Textarea" } },
    ], true);
    expect(clause).toContain('Key = "Alex"');
    expect(clause).toContain('"Text 19" LIKE "Alex"');
    expect(clause).not.toContain('"Text 20"');
    for (const attr of references) expect(clause).toContain(`("${attr.name}" = "Alex" OR "${attr.name}".label LIKE "Alex")`);
    expect(clause).not.toContain("Hidden owner");
    expect(clause).not.toContain("Notes");
    expect(buildAssetsQuery({ objectTypeId: "1", search: "Alex", attributes: [...text, ...references] }).where)
      .toContain('"Assigned to Student".label LIKE "Alex"');
    // Reference pickers retain their existing direct text search.
    expect(allFieldsClause("Alex", references)).toBe('(Key = "Alex")');
  });

  it("escapes reference names and terms and groups them with AQL and sorting", () => {
    const attr = { ...references[0], name: 'Owner "name"\\field' };
    const term = 'Alex "A"\\B';
    const predicate = `(${aqlAttr(attr.name)} = ${aqlString(term)} OR ${aqlAttr(attr.name)}.label LIKE ${aqlString(term)})`;
    const query = buildAssetsQuery({ objectTypeId: "1", search: term, searchField: attr.id, attributes: [attr], rawAql: '"Status" = "Active"', sort: { attrName: "Name", desc: true } });
    expect(query.full).toBe(`objectTypeId = 1 AND ${predicate} AND ("Status" = "Active") ORDER BY "Name" DESC`);
    expect(allFieldsClause(term, [attr], true)).toContain(predicate);
  });

  it("preserves scalar searches and clears the search predicate for blank input", () => {
    const attrs: ObjectTypeAttribute[] = [
      { id: "text", name: "Name", type: AttrType.Default, defaultType: { id: DefaultType.Text, name: "Text" } },
      { id: "number", name: "Count", type: AttrType.Default, defaultType: { id: DefaultType.Integer, name: "Integer" } },
      { id: "status", name: "Status", type: AttrType.Status },
    ];
    for (const [id, predicate] of [["text", '"Name" LIKE "42"'], ["number", '"Count" = "42"'], ["status", '"Status" = "42"'], [SEARCH_KEY, 'Key = "42"']]) {
      expect(buildAssetsQuery({ objectTypeId: "1", attributes: attrs, search: "42", searchField: id }).where).toBe(`objectTypeId = 1 AND ${predicate}`);
    }
    expect(buildAssetsQuery({ objectTypeId: "1", search: "  ", searchField: "student", attributes: references }).where).toBe("objectTypeId = 1");
  });
});

describe("list filters", () => {
  it("parses distinct trimmed lines without splitting commas or internal tabs", () => {
    expect(parseListFilter("  A,1 \r\nB\tC\rA,1\n\n  a,1  ")).toEqual(["A,1", "B\tC", "a,1"]);
    expect(parseListFilter(" \r\n\t")).toEqual([]);
  });

  it("escapes fields and values, grouping alternatives within the object query", () => {
    const filter = listFilterToAql('Serial "number"', ['a"b', "c\\d"], "exact");
    expect(filter).toBe('("Serial \\"number\\"" = "a\\"b" OR "Serial \\"number\\"" = "c\\\\d")');
    expect(buildAssetsQuery({ objectTypeId: "12", rawAql: filter }).where)
      .toBe(`objectTypeId = 12 AND (${filter})`);
    expect(listFilterToAql(SEARCH_KEY, ["DEV-1", "DEV-2"], "contains"))
      .toBe('(Key LIKE "DEV-1" OR Key LIKE "DEV-2")');
    expect(() => listFilterToAql(SEARCH_KEY, [], "exact")).toThrow();
  });

  it("builds an escaped Key membership filter and rejects an empty selection", () => {
    expect(selectedKeysToAql(["DEV-1", 'DEV "2"\\A'])).toBe('Key IN ("DEV-1", "DEV \\"2\\"\\\\A")');
    expect(selectedKeysToAql([])).toBeNull();
  });

  it("offers only visible text-like fields other than Key", () => {
    const attrs: ObjectTypeAttribute[] = [
      { id: "text", name: "Serial", type: AttrType.Default, defaultType: { id: DefaultType.Text, name: "Text" } },
      { id: "select", name: "Model", type: AttrType.Default, defaultType: { id: DefaultType.Select, name: "Select" } },
      { id: "key", name: "Key", type: AttrType.Default, defaultType: { id: DefaultType.Text, name: "Text" } },
      { id: "area", name: "Notes", type: AttrType.Default, defaultType: { id: DefaultType.Textarea, name: "Textarea" } },
      { id: "hidden", name: "Hidden", type: AttrType.Default, hidden: true, defaultType: { id: DefaultType.Text, name: "Text" } },
      { id: "number", name: "Number", type: AttrType.Default, defaultType: { id: DefaultType.Integer, name: "Integer" } },
      { id: "reference", name: "Owner", type: AttrType.User },
    ];
    expect(listFilterAttributes(attrs).map((attr) => attr.id)).toEqual(["text", "select"]);
  });
});
