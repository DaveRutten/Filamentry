export class InventoryNotFound extends Error {}
/** The request is valid but conflicts with the current data (409). */
export class InventoryConflict extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}
/** The request is understood but its values do not fit the data (400). */
export class InventoryInvalid extends Error {}
