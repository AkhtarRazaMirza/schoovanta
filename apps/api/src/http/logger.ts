export type LogLevel = 'info' | 'warn' | 'error';

type RequestLog = {
  requestId: string;
  method: string;
  route: string;
  statusCode: number;
  durationMs: number;
};

type ErrorLog = {
  requestId: string;
  method: string;
  route: string;
  statusCode: number;
  errorType: 'Error' | 'NonError';
};

function writeLog(level: LogLevel, event: string, fields: Record<string, string | number>): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...fields,
  };
  const serialized = JSON.stringify(entry);

  if (level === 'error') {
    console.error(serialized);
  } else if (level === 'warn') {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
}

export function logRequestCompleted(details: RequestLog): void {
  const level: LogLevel =
    details.statusCode >= 500 ? 'error' : details.statusCode >= 400 ? 'warn' : 'info';
  writeLog(level, 'http.request.completed', details);
}

export function logUnhandledError(error: unknown, details: Omit<ErrorLog, 'errorType'>): void {
  writeLog(details.statusCode >= 500 ? 'error' : 'warn', 'http.request.unhandled_error', {
    ...details,
    errorType: error instanceof Error ? 'Error' : 'NonError',
  });
}

export function logApplicationEvent(level: LogLevel, event: string): void {
  writeLog(level, event, {});
}
