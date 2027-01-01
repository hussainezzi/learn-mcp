// The connection every widget makes to its host: the standard ext-apps App, the host's colours and
// fonts (useHostStyles), and the latest tool result. Nothing Claude-only or ChatGPT-only.
import type { App } from "@modelcontextprotocol/ext-apps";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { useState } from "react";

/** A tool result as the widget sees it: the structured data, or the error text when the tool failed. */
export type ToolOutcome<T> = { kind: "waiting" } | { kind: "data"; data: T } | { kind: "error"; message: string };

type CallResult = Parameters<NonNullable<App["ontoolresult"]>>[0];

/** Turns a tool result into an outcome: isError results carry their message in the text content. */
export function outcomeOf<T>(result: CallResult): ToolOutcome<T> {
  const text = result.content?.find((c) => c.type === "text");
  const message = text && "text" in text ? text.text : "Something went wrong.";
  if (result.isError || !result.structuredContent) return { kind: "error", message };
  return { kind: "data", data: result.structuredContent as T };
}

/**
 * Connects to the host and returns the App (null until connected), the tool's input arguments and
 * the latest result. Handlers are set in onAppCreated, before connecting, so no result is missed.
 */
export function useWidget<T>(name: string) {
  const [outcome, setOutcome] = useState<ToolOutcome<T>>({ kind: "waiting" });
  const [input, setInput] = useState<Record<string, unknown>>({});
  const { app, error } = useApp({
    appInfo: { name, version: "0.11.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolinput = (params) => setInput(params.arguments ?? {});
      created.ontoolresult = (result) => setOutcome(outcomeOf<T>(result));
      created.ontoolcancelled = () => setOutcome({ kind: "error", message: "The request was cancelled." });
    },
  });
  useHostStyles(app, app?.getHostContext()); // theme, colour variables and fonts from the host
  return { app, input, outcome, setOutcome, connectError: error };
}
