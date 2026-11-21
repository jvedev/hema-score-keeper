import { t } from "@hema/ui";
import type { AppContext } from "../app-context";
import { competitionHeader, wireLinks } from "./competition";

/** Spec 5.4 "Board": the competition's posts with a form to post (Participants / Public), pin and delete. */
export async function renderBoardScreen(container: HTMLElement, context: AppContext, competitionId: string): Promise<void> {
  const [competition, board] = await Promise.all([context.client.competition(competitionId), context.client.board(competitionId)]);
  container.innerHTML = `${competitionHeader(competition, "board", context)}<competition-board manage></competition-board>`;
  wireLinks(container, context);

  const element = container.querySelector("competition-board")!;
  element.board = board;

  const act = async (action: () => Promise<unknown>, success: string, clear = false) => {
    element.setBusy(true);
    element.setError(null);
    try {
      await action();
      if (clear) {
        element.clearComposer();
      }
      element.board = await context.client.board(competitionId);
      context.toast(success);
    } catch (error) {
      element.setError(error instanceof Error ? error.message : String(error));
    } finally {
      element.setBusy(false);
    }
  };

  element.addEventListener("board-post-submitted", (event) =>
    void act(() => context.client.postToBoard(competitionId, event.detail), t("admin.boardPosted"), true),
  );
  element.addEventListener("board-pin-requested", (event) =>
    void act(
      () => context.client.pinBoardPost(competitionId, event.detail.postId, event.detail.pinned),
      t(event.detail.pinned ? "admin.boardPinned" : "admin.boardUnpinned"),
    ),
  );
  element.addEventListener("board-delete-requested", (event) => {
    if (window.confirm(t("admin.boardDeleteConfirm"))) {
      void act(() => context.client.deleteBoardPost(competitionId, event.detail.postId), t("admin.boardDeleted"));
    }
  });
}
