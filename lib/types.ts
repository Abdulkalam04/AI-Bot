import type { Attachment, AttachmentMeta } from "./attachments";

export type ChatContextValue = { label: string; iso: string };

export type Msg = {
  id: string;
  /** "error": an inline notice that a reply failed (not saved to history, not sent to the model). */
  role: "user" | "typing" | "reply" | "error";
  text?: string;
  fromComposer?: boolean;
  context?: ChatContextValue;
  leaving?: boolean;
  taskConfirmation?: string;
  /** Files attached to this message. Contents stay in memory only (for display and follow-up questions). */
  attachments?: Attachment[];
  /** Names/kinds of attached files, kept when the conversation is saved (the contents aren't). */
  attachmentMeta?: AttachmentMeta[];
};
