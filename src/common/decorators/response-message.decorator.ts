import { SetMetadata } from '@nestjs/common';

export type ResponseMessageByStatus = Partial<Record<number, string>>;
export type ResponseMessageValue = string | ResponseMessageByStatus;

export const RESPONSE_MESSAGE_METADATA_KEY = 'response_message';

export const ResponseMessage = (message: ResponseMessageValue) =>
  SetMetadata(RESPONSE_MESSAGE_METADATA_KEY, message);
