import { t } from "@hema/ui";
import type { AppContext } from "../app-context";
import type { Route } from "../router";

/**
 * `/ring/:token`: ring mode over the whole screen (plan phase 6). The scoring code is loaded only here. While this
 * device keeps the ring, leaving asks first (the button here, the back button through the context's leave guard).
 */
export async function renderRingScreen(context: AppContext, ringToken: string, returnTo: Route): Promise<() => void> {
  const { openHostedRing } = await import("@hema/score-keeper/ring");
  const ring = await openHostedRing({
    session: context.client.apiSession,
    ringToken,
    leave: () => {
      if (!mayLeave()) return;
      context.guardLeave(null);
      context.navigate(returnTo);
    },
  });
  const mayLeave = () => !ring.isKeeper || window.confirm(t("ring.confirmLeave"));
  context.guardLeave(mayLeave);
  return () => {
    context.guardLeave(null);
    ring.close();
  };
}
