import { quickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import fs from "fs";
import path from "path";

export interface CreateAttachableInput {
  file_name?: string;
  file_path?: string;
  note?: string;
  category?: string;
  content_type?: string;
  attachable_ref?: {
    entity_ref_type?: string;
    entity_ref_value?: string;
  };
}

export async function createQuickbooksAttachable(data: CreateAttachableInput): Promise<ToolResponse<any>> {
  try {
    await quickbooksClient.authenticate();
    const quickbooks = quickbooksClient.getQuickbooks();

    if (data.file_path) {
      const fileName = data.file_name || path.basename(data.file_path);
      const contentType = data.content_type || "application/pdf";
      const stream = fs.createReadStream(data.file_path);
      const entityType = data.attachable_ref?.entity_ref_type;
      const entityId = data.attachable_ref?.entity_ref_value;

      return new Promise((resolve) => {
        stream.on("error", (err) => {
          resolve({ result: null, isError: true, error: formatError(err) });
        });
        const callback = (err: any, created: any) => {
          if (err) resolve({ result: null, isError: true, error: formatError(err) });
          else resolve({ result: created, isError: false, error: null });
        };

        if (entityType && entityId) {
          (quickbooks as any).upload(fileName, contentType, stream, entityType, entityId, callback);
        } else {
          (quickbooks as any).upload(fileName, contentType, stream, callback);
        }
      });
    }

    const payload: any = { FileName: data.file_name };
    if (data.note) payload.Note = data.note;
    if (data.category) payload.Category = data.category;
    if (data.content_type) payload.ContentType = data.content_type;
    if (data.attachable_ref?.entity_ref_type && data.attachable_ref?.entity_ref_value) {
      payload.AttachableRef = [{
        EntityRef: {
          type: data.attachable_ref.entity_ref_type,
          value: data.attachable_ref.entity_ref_value
        }
      }];
    }

    return new Promise((resolve) => {
      (quickbooks as any).createAttachable(payload, (err: any, created: any) => {
        if (err) resolve({ result: null, isError: true, error: formatError(err) });
        else resolve({ result: created, isError: false, error: null });
      });
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
