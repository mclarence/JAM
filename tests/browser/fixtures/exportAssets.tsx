import { useState } from "react";
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { assetsApi } from "../../../src/api/assets";
import { connectionApi, fileApi } from "../../../src/api/client";
import { AttrType, DefaultType, type AssetObject, type ConnectionInfo, type ObjectTypeAttribute } from "../../../src/api/types";
import { ExportAssetsDialog } from "../../../src/components/assets/ExportAssetsDialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../src/components/ui/select";
import { AssetsPage } from "../../../src/pages/AssetsPage";
import { TitleBar } from "../../../src/components/layout/TitleBar";
import { TooltipProvider } from "../../../src/components/ui/overlays";
import { deletionScope, excludeDeleted, isSoftDeleted } from "../../../src/lib/deletion";
import { useSettings } from "../../../src/store/settings";
import { useUi } from "../../../src/store/ui";
import "../../../src/index.css";

const type = { id: "1", name: "Devices", objectSchemaId: "1" };
const params = new URLSearchParams(location.search);
const searchMode = params.get("mode") === "search";
const softDelete = searchMode && params.has("softDelete");
const connection: ConnectionInfo = {
  cloudId: "test",
  workspaceId: "test",
  siteUrl: "https://example.invalid",
  email: "test@example.invalid",
};
const attributes: ObjectTypeAttribute[] = [
  { id: "name", name: "Name", type: AttrType.Default, label: true, defaultType: { id: DefaultType.Text, name: "Text" } },
  { id: "room", name: "Room", type: AttrType.Default, defaultType: { id: DefaultType.Text, name: "Text" } },
];
const objects: AssetObject[] = ["Lab", "Office"].map((room, index) => {
  const id = String(index + 1);
  return {
    id,
    objectKey: `DEV-${id}`,
    label: `Device ${id}`,
    objectType: type,
    created: "2026-01-01",
    updated: "2026-01-01",
    attributes: [
      { objectTypeAttributeId: "name", objectAttributeValues: [{ value: `Device ${id}` }] },
      { objectTypeAttributeId: "room", objectAttributeValues: [{ value: room }] },
    ],
  };
});

if (searchMode) {
  for (const [id, name, labels] of [
    ["employee", "Assigned to Employee", ["Alex Employee", "Jamie Employee"]],
    ["student", "Assigned to Student", ["Casey Student", "Alex Student"]],
  ] as const) {
    attributes.push({ id, name, type: AttrType.ObjectReference });
    objects.forEach((object, index) => object.attributes.push({
      objectTypeAttributeId: id,
      objectAttributeValues: [{ referencedObject: { id: `${id}-${index}`, objectKey: `${id.toUpperCase()}-${index}`, label: labels[index] } }],
    }));
  }
  objects.push({
    ...objects[0], id: "3", objectKey: "DEV-3", label: "Device 3",
    attributes: [{ objectTypeAttributeId: "name", objectAttributeValues: [{ value: "Device 3" }] }],
  });
}
if (softDelete) {
  attributes.push({ id: "asset-tag", name: "Asset Tag", type: AttrType.Default, defaultType: { id: DefaultType.Text, name: "Text" } });
  // One live match has a tag, another has no tag, and a third match is deleted.
  objects[0].attributes.push({ objectTypeAttributeId: "asset-tag", objectAttributeValues: [{ value: "DEV001" }] });
  objects.push({
    ...objects[0], id: "4", objectKey: "DEV-4", label: "Deleted device",
    attributes: objects[0].attributes.map((attr) => attr.objectTypeAttributeId === "asset-tag"
      ? { ...attr, objectAttributeValues: [{ value: "DELETE" }] } : attr),
  });
}

const searches: { query: string; startAt: number }[] = [];
const counts: string[] = [];
const completedPages: number[] = [];
const requestedIds: string[] = [];
const returnedIds: string[] = [];
const writes: { path: string; content: string }[] = [];
const saveDialogs: unknown[] = [];
let readError: string | undefined;
let waitForRead: Promise<void> | undefined;
let releaseRead: (() => void) | undefined;
let savePath: string | null = "/fixture/assets.csv";
let listError: string | undefined;
const listMode = params.get("mode") === "list" || searchMode;
let releasePage: (() => void) | undefined;
const pageWait = params.has("pausePage")
  ? new Promise<void>((resolve) => { releasePage = resolve; })
  : undefined;

function listMatches(query: string) {
  if (!listMode) return objects;
  const visible = objects.filter((object) => !softDelete || !isSoftDeleted(object, useSettings.getState().deletions, connection));
  const clauses = [...query.matchAll(/(Key|"[^"]+"(?:\.label)?) (LIKE|=) ("(?:\\.|[^"\\])*")/g)];
  if (!clauses.length) return visible;
  return visible.filter((object) => clauses.some(([, field, operator, quoted]) => {
    const value = JSON.parse(quoted) as string;
    const name = field.replace(/\.label$/, "").slice(1, -1);
    const attr = attributes.find((attribute) => attribute.name === name);
    const values = object.attributes.find((attribute) => attribute.objectTypeAttributeId === attr?.id)?.objectAttributeValues ?? [];
    const actuals = field === "Key" ? [object.objectKey] : values.map((entry) =>
      field.endsWith(".label") ? entry.referencedObject?.label ?? "" : entry.referencedObject?.objectKey ?? entry.value ?? "",
    );
    return actuals.some((actual) => operator === "=" ? actual.toLowerCase() === value.toLowerCase() : actual.toLowerCase().includes(value.toLowerCase()));
  }));
}

const visibleQuery = (query: string) => softDelete ? excludeDeleted(query, useSettings.getState().deletions, connection) : query;

const fixture = {
  searches,
  counts,
  completedPages,
  requestedIds,
  returnedIds,
  writes,
  saveDialogs,
  failNextRead: () => { readError = "Fixture fetch failed"; },
  pauseRead: () => {
    if (waitForRead) throw new Error("A fixture read is already paused");
    waitForRead = new Promise((resolve) => { releaseRead = resolve; });
  },
  resumeRead: () => {
    if (!releaseRead) throw new Error("No fixture read is paused");
    const release = releaseRead;
    releaseRead = undefined;
    waitForRead = undefined;
    release();
  },
  setSavePath: (path: string | null) => { savePath = path; },
  setSearch: (search: string) => useUi.getState().setSearch(search),
  currentSearch: () => useUi.getState().search,
  setListError: (message: string | undefined) => { listError = message; },
  resumePage: () => {
    if (!releasePage) throw new Error("No fixture page is paused");
    releasePage();
    releasePage = undefined;
  },
};

export type ExportFixture = typeof fixture;
declare global {
  interface Window { exportFixture: ExportFixture }
}
window.exportFixture = fixture;

connectionApi.get = async () => connection;
assetsApi.listSchemas = async () => [{ id: "1", name: "Test", objectSchemaKey: "TEST" }];
assetsApi.listObjectTypes = async () => [type];
assetsApi.getObjectTypeAttributes = async () => attributes;
assetsApi.listStatusTypes = async () => [];
assetsApi.countObjects = async (query) => {
  query = visibleQuery(query);
  counts.push(query);
  return listMatches(query).length;
};
assetsApi.searchObjects = async (query, startAt = 0, maxResults = 100) => {
  query = visibleQuery(query);
  searches.push({ query, startAt });
  if (listError) throw new Error(listError);
  if (startAt > 0 && pageWait) await pageWait;
  completedPages.push(startAt);
  const matches = listMatches(query);
  const pageSize = listMode ? 1 : maxResults;
  const values = matches.slice(startAt, startAt + pageSize);
  return structuredClone({
    startAt,
    maxResults: pageSize,
    total: matches.length,
    isLast: startAt + values.length >= matches.length,
    values,
  });
};
assetsApi.searchExportObjects = async (query, startAt = 0, selected = false) => {
  if (!selected) query = visibleQuery(query);
  searches.push({ query, startAt });
  if (waitForRead) await waitForRead;
  if (readError) {
    const message = readError;
    readError = undefined;
    throw new Error(message);
  }
  const ids = selected ? query.match(/\(([^)]+)\)/)![1].split(",") : undefined;
  const matches = (selected ? objects : listMatches(query)).filter((object) => !ids || ids.includes(object.id));
  const values = matches.slice(startAt, startAt + 100);
  returnedIds.push(...values.map((object) => object.id));
  return structuredClone({ startAt, maxResults: 100, total: matches.length, isLast: startAt + values.length >= matches.length, values });
};
assetsApi.getObject = async (id) => {
  requestedIds.push(id);
  throw new Error("Export must not request asset details");
};
fileApi.saveCsv = async (path, content) => { writes.push({ path, content }); };

document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const root = document.getElementById("root");
if (!root) throw new Error("Missing test root");

if (params.get("mode") === "assets" || params.get("mode") === "presets" || listMode) {
  if (listMode) mockIPC((command, payload) => {
    if (command !== "plugin:dialog|save") throw new Error(`Unexpected fixture command: ${command}`);
    saveDialogs.push(payload);
    return savePath;
  });
  useSettings.setState({
    schemaId: "1", objectTypeId: "1", columns: {}, rules: [],
    deletions: softDelete ? { [deletionScope(connection, "1")]: {
      method: "soft", marker: { attributeId: "asset-tag", attributeName: "Asset Tag", value: { raw: "DELETE", display: "DELETE" } },
    } } : {},
    ...(params.get("mode") === "presets" ? {} : { aqlPresets: [] }),
  });
  useUi.setState({ editing: null, staleAssets: {}, search: "", rawAql: "" });
  createRoot(root).render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider><div className="flex h-screen flex-col">{searchMode && <TitleBar />}<AssetsPage /></div></TooltipProvider>
    </QueryClientProvider>,
  );
} else {
  mockIPC((command, payload) => {
    if (command !== "plugin:dialog|save") throw new Error(`Unexpected fixture command: ${command}`);
    saveDialogs.push(payload);
    return savePath;
  });
  const allColumns = params.get("attributes") === "none" ? [] : attributes;
  const visibleColumns = params.get("visible") === "none" ? [] : allColumns.slice(0, 1);
  const selectedIds = params.get("selected") === "none" ? [] : params.get("selected") === "missing" ? ["2", "3"] : ["2"];

  function Fixture() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <Toaster />
        <div className="w-80 p-6">
          <Select defaultValue="reference">
            <SelectTrigger data-testid="reference-trigger"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="reference">Reference choice</SelectItem></SelectContent>
          </Select>
        </div>
        {open && (
          <ExportAssetsDialog
            aql={'objectTypeId = 1 ORDER BY "Name" ASC'}
            typeId="1"
            typeName="Devices"
            connection={connection}
            selectedIds={selectedIds}
            visibleColumns={visibleColumns}
            allColumns={allColumns}
            onClose={() => setOpen(false)}
          />
        )}
      </>
    );
  }

  createRoot(root).render(<Fixture />);
}
