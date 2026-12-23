import { useCallback, useEffect, useState } from "react";
import type { CatalogRecipe } from "../types";
import { fetchChefLatest } from "../bridge/recipesApi";
import { CreateScreen } from "./CreateScreen";
import { SnapRecipeScreen } from "./SnapRecipeScreen";
import { RecipeEditor } from "../components/RecipeEditor";
import { RecipeRow } from "../components/RecipeRow";
import { LoadError } from "../components/ErrorBanner";
import { Icon } from "../icons";
import { plainError } from "../features/plainError";
import { isRecipeHidden } from "../features/blockedAuthors";

export const CHEF_NAME = "Chef Payson";

type Mode =
  | { kind: "list" }
  | { kind: "write" }
  | { kind: "snap" }
  | { kind: "edit"; recipe: CatalogRecipe };

/**
 * Chef Payson's private Studio (only mounted when whoami().isChef). His space to
 * publish promoted recipes — via the shared manual/snap create flows in chef
 * mode — each with an optional long-form blog. Publishing marks the recipe
 * chef_featured + public server-side, so it surfaces app-wide as his newest.
 *
 * A chef sees the recipes they published, which are the ones they can change.
 * An admin can change any chef's, so an admin sees them all.
 */
export function StudioScreen({ isAdmin }: { isAdmin: boolean }) {
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const [posts, setPosts] = useState<CatalogRecipe[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const l = await fetchChefLatest(100);
      setPosts(l.filter((r) => (isAdmin || r.mine) && !isRecipeHidden(r.id)));
      setError(null);
    } catch (e) {
      setError(plainError(e));
    }
  }, [isAdmin]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const backToList = () => {
    setMode({ kind: "list" });
    void refresh();
  };

  if (mode.kind === "write" || mode.kind === "snap" || mode.kind === "edit") {
    return (
      <div className="create-screen">
        <div className="detail-actions">
          <button className="btn ghost" onClick={backToList}>
            <Icon name="chevron-down" className="back-caret" /> Studio
          </button>
        </div>
        {mode.kind === "write" && <CreateScreen chefMode onPublished={refresh} />}
        {mode.kind === "snap" && <SnapRecipeScreen chefMode onPublished={refresh} />}
        {mode.kind === "edit" && (
          <RecipeEditor
            initial={mode.recipe}
            editId={mode.recipe.id}
            chefMode
            onPublished={refresh}
            onStartOver={backToList}
            startOverLabel="Back to Studio"
          />
        )}
      </div>
    );
  }

  return (
    <div className="studio-screen">
      <div className="studio-hero">
        <span className="studio-badge"><Icon name="utensils" /></span>
        <div>
          <h2 style={{ margin: 0 }}>{CHEF_NAME}'s Studio</h2>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
            Publish a recipe and it goes out to everyone as "{CHEF_NAME}'s newest recipe."
            Add an optional story readers can scroll through.
          </p>
        </div>
      </div>

      <div className="capture-buttons" style={{ justifyContent: "flex-start", marginTop: 16 }}>
        <button className="btn" onClick={() => setMode({ kind: "write" })}>
          <Icon name="pen" /> Write a recipe
        </button>
        <button className="btn secondary" onClick={() => setMode({ kind: "snap" })}>
          <Icon name="camera" /> Snap a recipe
        </button>
      </div>

      <h3 style={{ marginBottom: 8 }}>{isAdmin ? "Published chef recipes" : "Your published recipes"}</h3>
      {error && <LoadError what="The published recipes could not be loaded." why={error} onRetry={refresh} />}
      {posts === null ? (
        !error && <div className="center-spinner"><div className="spinner" /></div>
      ) : posts.length === 0 ? (
        <div className="empty-state">
          <Icon name="bowl-food" className="empty-icon" />
          <div>No recipes published yet. Write or snap your first one above.</div>
        </div>
      ) : (
        <div className="browse-list">
          {posts.map((r) => (
            <RecipeRow
              key={r.id}
              fi={{ kind: "catalog", id: r.id, recipe: r, favorite: false }}
              onOpen={() => setMode({ kind: "edit", recipe: r })}
            />
          ))}
        </div>
      )}
    </div>
  );
}
