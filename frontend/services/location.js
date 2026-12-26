import * as Location from "expo-location";

export async function getForegroundLocation({
  accuracy = Location.Accuracy.Balanced,
  timeoutMs = 20000,
} = {}) {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== "granted") {
    throw new Error(
      "Location permission was not granted. Allow location access in Android settings and try again."
    );
  }

  const enabled = await Location.hasServicesEnabledAsync();
  if (!enabled) {
    throw new Error("Turn on device location services and try again.");
  }

  let timeoutId;
  try {
    return await Promise.race([
      Location.getCurrentPositionAsync({ accuracy }),
      new Promise((_, reject) => {
        timeoutId = setTimeout(
          () =>
            reject(
              new Error(
                "Getting your current location took too long. Move to an open area and retry."
              )
            ),
          timeoutMs
        );
      }),
    ]);
  } catch (error) {
    throw new Error(
      error instanceof Error && error.message
        ? `Could not get your current location: ${error.message}`
        : "Could not get your current location. Try again outdoors."
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
