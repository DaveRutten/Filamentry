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
  "req.headers.cookie",
  "res.headers[\"set-cookie\"]",
  "clientSecret",
  "currentPassword",
  "newPassword",
  "current",
  "next",
  "*.clientSecret",
  "*.currentPassword",
  "*.newPassword",
  "*.current",
  "*.next",
  "*.oidc.clientSecret",
  "*.cookie",
];

export function createLogger(level: string, stream?: DestinationStream): Logger {
  return pino({ level, redact: { paths: REDACT_PATHS, censor: "[redacted]" } }, stream);
}
