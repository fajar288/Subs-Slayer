import { browser } from "wxt/browser";
import type { ExtensionMessage, MessageResultMap } from "./protocol";

interface RuntimeResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export async function sendExtensionMessage<M extends ExtensionMessage>(
  message: M,
): Promise<MessageResultMap[M["type"]]> {
  const response = (await browser.runtime.sendMessage(message)) as
    | RuntimeResponse<MessageResultMap[M["type"]]>
    | undefined;
  if (!response) {
    throw new Error("No response from SubsSlayer background worker.");
  }
  if (!response.ok) {
    throw new Error(response.error ?? "Extension background request failed.");
  }
  return response.data as MessageResultMap[M["type"]];
}
