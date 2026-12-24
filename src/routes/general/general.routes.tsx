import { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import type { AppContext } from "../../context.ts";
import { cacheControl, noCache } from "../middleware.ts";
import { AboutPage } from "./AboutPage.tsx";
import { HomePage } from "./HomePage.tsx";
import { PrivacyPage } from "./PrivacyPage.tsx";
import { StatusPage } from "./StatusPage.tsx";
import { TermsPage } from "./TermsPage.tsx";

const ONE_DAY_SECONDS = 86400;
const HOME_RANKINGS = 9;

export function createGeneralRoutes({ healthCheck, rankings, routeStatus, status }: AppContext) {
  const app = new OpenAPIHono();

  app.get("/", cacheControl(ONE_DAY_SECONDS), (c) => {
    const { data } = rankings.getRankings({ per_page: HOME_RANKINGS, units: "kg" });
    return c.render(<HomePage rankings={data} />);
  });

  app.get("/about", cacheControl(ONE_DAY_SECONDS), (c) =>
    c.render(<AboutPage />, { title: "About" }),
  );

  app.get("/contact", (c) =>
    c.redirect("https://github.com/wajeht/close-powerlifting/issues/new/choose", 301),
  );

  app.get("/terms", cacheControl(ONE_DAY_SECONDS), (c) =>
    c.render(<TermsPage />, { title: "Terms of Service" }),
  );

  app.get("/privacy", cacheControl(ONE_DAY_SECONDS), (c) =>
    c.render(<PrivacyPage />, { title: "Privacy Policy" }),
  );

  app.get("/status", noCache, (c) => {
    routeStatus.refresh();
    const { entries, source_last_modified, ingested_at } = status.getStatus();
    return c.render(
      <StatusPage
        ready={healthCheck.isReady()}
        rowCount={entries}
        sourceLastModified={source_last_modified}
        ingestedAt={ingested_at}
        routeGroups={routeStatus.getRouteGroups()}
        allGood={routeStatus.getHealth()}
      />,
      { title: "Status" },
    );
  });

  function sendHealthCheck(c: Context) {
    const health = healthCheck.getHealthCheck();
    const ready = health.data === "ready";
    return c.json({ status: ready ? "ok" : "warming up", ...health }, ready ? 200 : 503);
  }

  app.get("/health-check", sendHealthCheck);
  app.get("/healthz", sendHealthCheck);

  return app;
}
