import pino, { type DestinationStream, type Logger } from "pino";

export const REDACT_PATHS = [
  "password",
  "accessToken",
  "token",
  "accessCode",
  "code",
  "*.password",
  "*.accessToken",
  "*.token",
  "*.accessCode",
  "*.code",
  "*.authorization",
  "*.*.password",
  "*.*.accessToken",
  "*.*.token",
  "*.*.accessCode",
  "req.headers.authorization",
];

export function createLogger(level: string, stream?: DestinationStream): Logger {
  return pino({ level, redact: { paths: REDACT_PATHS, censor: "[redacted]" } }, stream);
}
