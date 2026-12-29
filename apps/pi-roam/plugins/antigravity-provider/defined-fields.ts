// Values as Chord serves them: JSON, in which a field is there or it isn't. One that is there and `undefined` makes the
// comparison with the value before throw, and whoever holds the object never hears of the change.

/** `value` without its fields that are `undefined`. */
export function definedFields<T extends object>(value: T): T {
	// Only optional fields can be `undefined`, and `T` allows those to be missing.
	return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;
}
