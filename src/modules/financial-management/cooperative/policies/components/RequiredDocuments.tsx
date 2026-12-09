"use client";

import { useState } from "react";
import { Search, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CooperativeFilterBar, CooperativeFilterField, CooperativeFilterSummary } from "../../components/CooperativeFilterBar";
import { CooperativePager } from "../../components/CooperativePager";
import { Panel, StatusChip } from "../../console/components/ui";
import { type PolicyContext, usePolicyEditor } from "../policy-client";
import type { DocumentRule, DocumentType } from "../policy-types";
import { PolicyDialog, PolicyInput, PolicySelect } from "./PolicyForm";

const scopes = { MEMBERSHIP: "Membership", CLEARANCE: "Exit clearance" } as const;

function DocumentTypeEditor({ context, type, close }: { context: PolicyContext; type: DocumentType | null; close: () => void }) {
  const [name, setName] = useState(type?.name ?? "");
  const [isActive, setActive] = useState(type?.isActive ?? true);
  const editor = usePolicyEditor(context, latest => latest.documentTypes.find(row => row.id === type?.id) ?? null);
  return <PolicyDialog title={type ? "Edit document type" : "Add document type"}
    description="Document types are shared across membership, loan products, and exit clearance."
    editor={editor} onClose={close} onSubmit={event => {
      event.preventDefault();
      void editor.save({ section: "documentType", data: { id: type?.id, name, isActive } })
        .then(saved => { if (saved) close(); });
    }}>
    <PolicyInput label="Document name" maxLength={60} value={name} onChange={event => setName(event.target.value)} />
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="accent-primary" checked={isActive} onChange={event => setActive(event.target.checked)} />
      Available for new requirements
    </label>
  </PolicyDialog>;
}

function DocumentRuleEditor({ context, scope, rule, close }: {
  context: PolicyContext;
  scope: DocumentRule["scope"];
  rule?: DocumentRule;
  close: () => void;
}) {
  const [documentId, setDocumentId] = useState(String(rule?.documentTypeId ?? ""));
  const [enforcement, setEnforcement] = useState(rule?.enforcement === "BLOCK" ? "BLOCK" : "WARN");
  const [required, setRequired] = useState(true);
  const editor = usePolicyEditor(context, latest => latest.documentRules.find(
    row => row.scope === scope && row.documentTypeId === Number(documentId)) ?? null);
  const types = context.state.documentTypes.filter(type => type.id === rule?.documentTypeId ||
    (type.isActive && !context.state.documentRules.some(row => row.scope === scope && row.isActive && row.documentTypeId === type.id)));

  return <PolicyDialog title={`${scopes[scope]} document requirement`}
    description={scope === "CLEARANCE" ? "Choose what happens when this document is missing." : "Add this document to the enrollment checklist."}
    editor={editor} onClose={close} onSubmit={event => {
      event.preventDefault();
      const common = { documentTypeId: Number(documentId), isActive: required };
      const data = scope === "MEMBERSHIP" ? { ...common, scope, enforcement: "CHECK" as const }
        : { ...common, scope, enforcement: enforcement === "BLOCK" ? "BLOCK" as const : "WARN" as const };
      void editor.save({ section: "documentRule", data }).then(saved => { if (saved) close(); });
    }}>
    <PolicySelect label="Document type" value={documentId} onChange={event => setDocumentId(event.target.value)} disabled={!!rule}>
      <option value="">Select a document type</option>
      {types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
    </PolicySelect>
    {!types.length && <p className="text-sm text-muted-foreground">Add a document type to the catalog to create another requirement.</p>}
    {scope === "CLEARANCE" && <PolicySelect label="If missing" value={enforcement} onChange={event => setEnforcement(event.target.value)}>
      <option value="WARN">Warn and allow clearance</option>
      <option value="BLOCK">Block clearance</option>
    </PolicySelect>}
    {rule && <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="accent-primary" checked={required} onChange={event => setRequired(event.target.checked)} />
      Include in current requirements
    </label>}
  </PolicyDialog>;
}

export function RequiredDocuments({ context }: { context: PolicyContext }) {
  const [documentType, setDocumentType] = useState<DocumentType | null>();
  const [editing, setEditing] = useState<{ scope: DocumentRule["scope"]; rule?: DocumentRule }>();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const { documentTypes, documentRules } = context.state;
  const visible = documentTypes.filter(type => type.name.toLowerCase().includes(search.trim().toLowerCase()));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(visible.length / 25)));
  const hasSearch = Boolean(search.trim());

  return <div className="space-y-4">
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {(Object.keys(scopes) as DocumentRule["scope"][]).map(scope => {
        const requirements = documentRules.filter(rule => rule.scope === scope && rule.isActive);
        return <Panel
          key={scope}
          title={`${scopes[scope]} requirements`}
          description={scope === "MEMBERSHIP"
            ? "Documents checked when an employee enrolls as a member."
            : "Documents checked before an exit clearance can be completed."}
          actions={<Button variant="outline" size="sm" onClick={() => setEditing({ scope })}>Add requirement</Button>}
        >
          {requirements.length ? <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader><TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead>Document</TableHead><TableHead>Enforcement</TableHead><TableHead className="text-right">Action</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {requirements.map(rule => {
                  const enforcement = rule.enforcement === "BLOCK" ? "BLOCK" : rule.enforcement === "WARN" ? "WARN" : "CHECK";
                  const label = rule.enforcement === "BLOCK" ? "Block" : rule.enforcement === "WARN" ? "Warn" : "Checklist";
                  return <TableRow key={rule.id}>
                    <TableCell className="whitespace-normal">{documentTypes.find(type => type.id === rule.documentTypeId)?.name ?? "Unavailable document type"}</TableCell>
                    <TableCell><StatusChip status={enforcement} label={label} /></TableCell>
                    <TableCell className="text-right"><Button variant="outline" size="sm" onClick={() => setEditing({ scope, rule })}>Edit</Button></TableCell>
                  </TableRow>;
                })}
              </TableBody>
            </Table>
          </div> : <p className="py-6 text-center text-sm text-muted-foreground">No required documents configured.</p>}
        </Panel>;
      })}
    </div>

    <Panel
      title="Document types"
      description="Shared catalog of documents used by membership, loan products, and exit clearance."
      actions={<Button size="sm" onClick={() => setDocumentType(null)}>Add document type</Button>}
    >
      <CooperativeFilterBar>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <CooperativeFilterField label="Search document types">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={event => { setSearch(event.target.value); setPage(1); }}
                placeholder="Name" className="h-9 pl-8" />
            </div>
          </CooperativeFilterField>
        </div>
        <CooperativeFilterSummary count={visible.length} noun="document types" hasFilters={hasSearch}
          onClear={() => { setSearch(""); setPage(1); }} />
      </CooperativeFilterBar>

      {visible.length ? <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <Table className="min-w-[560px]">
          <TableHeader><TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead>Name</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Action</TableHead>
          </TableRow></TableHeader>
          <TableBody>{visible.slice((currentPage - 1) * 25, currentPage * 25).map(type => <TableRow key={type.id}>
            <TableCell className="whitespace-normal">{type.name}</TableCell>
            <TableCell><StatusChip status={type.isActive ? "ACTIVE" : "ARCHIVED"} label={type.isActive ? "Active" : "Archived"} /></TableCell>
            <TableCell className="text-right"><Button variant="outline" size="sm" onClick={() => setDocumentType(type)}>Edit</Button></TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </div> : <div className="flex flex-col items-center gap-2 py-10 text-center">
        <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground"><SearchX className="size-5" /></span>
        <p className="text-sm font-medium">{hasSearch ? "No document types match your search" : "No document types configured"}</p>
        <p className="max-w-sm text-xs text-muted-foreground">{hasSearch ? "Try a different name." : "Add a document type to begin."}</p>
        {hasSearch && <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => { setSearch(""); setPage(1); }}>Clear search</Button>}
      </div>}

      <CooperativePager page={currentPage} pageSize={25} total={visible.length}
        hasMore={currentPage * 25 < visible.length} onPage={setPage} />
    </Panel>

    {documentType !== undefined && <DocumentTypeEditor context={context} type={documentType} close={() => setDocumentType(undefined)} />}
    {editing && <DocumentRuleEditor context={context} {...editing} close={() => setEditing(undefined)} />}
  </div>;
}
