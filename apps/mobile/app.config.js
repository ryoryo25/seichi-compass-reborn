const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const withAndroidGoogleMapsApiKey = (config, apiKey) =>
  withAndroidManifest(config, (modConfig) => {
    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(
      modConfig.modResults,
    );
    if (apiKey) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        mainApplication,
        'com.google.android.geo.API_KEY',
        apiKey,
      );
    } else {
      AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(
        mainApplication,
        'com.google.android.geo.API_KEY',
      );
    }
    return modConfig;
  });

module.exports = ({ config }) => {
  const androidGoogleMapsApiKey =
    process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim();

  const nextConfig = {
    ...config,
    android: {
      ...config.android,
      ...(androidGoogleMapsApiKey
        ? {
            config: {
              ...config.android?.config,
              googleMaps: {
                ...config.android?.config?.googleMaps,
                apiKey: androidGoogleMapsApiKey,
              },
            },
          }
        : {}),
    },
  };

  return withAndroidGoogleMapsApiKey(nextConfig, androidGoogleMapsApiKey);
};
