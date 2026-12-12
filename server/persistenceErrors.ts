// Shared revision conflict contract; importing it does not open or load PostgreSQL.
export class PersistentStateConflictError extends Error {
  readonly expectedRevision: number;
  readonly actualRevision: number | null;

  constructor(expectedRevision: number, actualRevision: number | null) {
    super(
      actualRevision === null
        ? 'Der gespeicherte ZERO-Datenstand wurde zwischenzeitlich entfernt. Bitte erneut laden.'
        : `Der ZERO-Datenstand wurde parallel geändert (erwartet Revision ${expectedRevision}, aktuell ${actualRevision}). Bitte erneut laden und den Vorgang wiederholen.`
    );
    this.name = 'PersistentStateConflictError';
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}
