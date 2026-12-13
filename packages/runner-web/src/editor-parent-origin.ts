export function editorParentOrigin(locationOrigin: string, configuredOrigin: string | null): string {
  return locationOrigin === "app://player" && configuredOrigin === "app://editor"
    ? configuredOrigin
    : locationOrigin;
}
