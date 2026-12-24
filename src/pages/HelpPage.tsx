import { useState } from "react";
import { parseTag } from "../../shared/tags";
import { BookmarkIcon } from "../components/BookmarkButton";
import { TagChip } from "../components/TagChip";
import { Link } from "../lib/router";
import { facetCounts, filterGroups, matchesTagFilter } from "../lib/tagFilter";

// Keep the seed examples independent of the current recipe list and its filters.
const examples = [
  { title: "Fluffy pancakes", tags: ["course:breakfast"] },
  { title: "Apple cinnamon overnight oats", tags: ["course:breakfast", "diet:vegan"] },
  { title: "Spaghetti aglio e olio", tags: ["course:main", "diet:vegan"] },
];
const tagLists = examples.map((r) => r.tags);
const groups = filterGroups(tagLists);

function FilterDemo() {
  const [selected, setSelected] = useState(new Set(["course:breakfast"]));
  const counts = facetCounts(tagLists, selected);
  const matches = examples.filter((r) => matchesTagFilter(r.tags, selected));

  function toggle(tag: string) {
    const next = new Set(selected);
    if (!next.delete(tag)) next.add(tag);
    setSelected(next);
  }

  return (
    <>
      <p>
        Try <b>main</b>, then <b>vegan</b> on these examples.
      </p>
      {groups.map(({ group, tags }) => (
        <fieldset key={group} className="chips" aria-label={`Example ${group} tags`}>
          <span className="tag-group" data-group={group}>
            {group}
          </span>
          {tags.map(({ tag }) => (
            <button
              key={tag}
              type="button"
              className={`chip tag-chip${selected.has(tag) ? " on" : ""}`}
              data-group={group}
              aria-pressed={selected.has(tag)}
              onClick={() => toggle(tag)}
            >
              {parseTag(tag)?.value} <span className="small muted">{counts.get(tag) ?? 0}</span>
            </button>
          ))}
        </fieldset>
      ))}
      <div className="help-results">
        <button type="button" className="link small" onClick={() => setSelected(new Set())}>
          clear
        </button>
        <div aria-live="polite" aria-atomic="true">
          <strong>{matches.length === 1 ? "1 match" : `${matches.length} matches`}</strong>
          {matches.map((r) => (
            <div key={r.title}>{r.title}</div>
          ))}
        </div>
      </div>
    </>
  );
}

export function HelpPage() {
  return (
    <main className="page help">
      <div className="page-title">
        <h1>Help</h1>
        <Link href="/">← Recipes</Link>
      </div>
      <nav className="chips" aria-label="Help topics">
        {["Filters", "Tags", "Saved", "Cooking", "Import", "MCP"].map((topic) => (
          <a key={topic} className="chip" href={`#${topic.toLowerCase()}`}>
            {topic}
          </a>
        ))}
      </nav>
      <section id="filters">
        <h2>Filter recipes</h2>
        <p>
          Tap a group to see its tags. Pick two courses for <b>either</b> one. Add a diet and recipes must match <b>both</b> course and diet.
        </p>
        <FilterDemo />
        <p>
          Search by title, ingredient, tag or notes. Use <b>duration</b> for total time. Tap <b>×</b> to drop one filter or <b>clear</b> to reset the filters,
          search and sort.
        </p>
      </section>
      <section id="tags">
        <h2>Tag a recipe</h2>
        <p>
          Open a recipe, find <b>Tags</b> and type a label. Tap the suggestion to add it for everyone.
        </p>
        <div className="row wrap gap">
          <code>list:next-up</code>
          <span aria-hidden="true">→</span>
          <TagChip tag="list:next-up" />
        </div>
        <p>
          Choose <b>list → next-up</b> to find those recipes. To remove a tag from a recipe, tap <b>×</b>, then <b>remove?</b>
        </p>
      </section>
      <section id="saved">
        <h2>Save or archive</h2>
        <p>
          <BookmarkIcon filled /> <b>Saved</b> shows your bookmarks. Tap the bookmark on a recipe to keep it available offline.
        </p>
        <p>
          <b>Archive</b> hides a recipe from All and Saved for everyone. Open it in <b>Archived</b> and tap <b>Unarchive</b> to bring it back.
        </p>
      </section>
      <section id="cooking">
        <h2>Scale, shop and cook</h2>
        <p>
          Set the servings before you tap <b>Add to shopping list</b>. The shared cart gets the scaled amounts.
        </p>
        <div className="help-example help-scale">
          <span>
            4 servings
            <br />
            200 g flour
          </span>
          <span aria-hidden="true">→</span>
          <span>
            8 servings<span className="scale-chip">×2</span>
            <br />
            400 g flour
          </span>
        </div>
        <p>
          Tap an underlined ingredient in a step to see its amount. In <b>Cooking mode</b>, amounts appear in the steps. Tap ingredients and steps to tick them
          off.
        </p>
      </section>
      <section id="import">
        <h2>Import a recipe</h2>
        <p>
          Write a recipe with <Link href="/recipes/new">+ New</Link> or paste a URL in <Link href="/import">Import from link</Link>. For a video, paste the
          recipe text in <b>Notes</b> too.
        </p>
        <p>
          When AI is available, <b>Claude Sonnet 5.5</b> turns the page and your notes into a draft. Fridge Door checks it against its recipe schema, including
          amounts, units, steps and tags.
        </p>
        <div className="help-example">
          “200 g flour” → <b>200</b> · <b>g</b> · <b>flour</b>
        </div>
        <p>
          Review the draft before tapping <b>Save</b>. On save, <b>Claude Haiku 5.5</b> can match unfamiliar ingredients to shopping aisles.
        </p>
      </section>
      <section id="mcp">
        <h2>Connect Claude with MCP</h2>
        <p>
          MCP (Model Context Protocol) lets you use Fridge Door from a chat. With your approval, Claude can search, create and edit recipes as you and add
          ingredients to the shared shopping list.
        </p>
        <p>Add this URL as a custom connector in Claude, then sign in and approve access.</p>
        <code className="help-url">{location.origin}/mcp</code>
        <div className="help-example">“Find my saved vegan mains that take 30 minutes or less.”</div>
      </section>
    </main>
  );
}
