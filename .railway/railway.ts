import { defineRailway, project, service, volume } from "railway/iac";

export const partial = "halo-coin";

export default defineRailway(() => {
  const dataVolume = volume("halo-coin-volume", {
    region: "ams",
    sizeMB: 500,
    allowOnlineResize: true,
    alerts: { usage: { "80": {}, "95": {}, "100": {} } },
  });

  const haloCoin = service("halo-coin", {
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/",
    healthcheckTimeout: 120,
    replicas: { "ams": 1 },
    volumeMounts: { "/data": dataVolume },
  });

  return project("halo-coin-indonesia", {
    variables: { managed: false },
    resources: [dataVolume, haloCoin],
  });
});
