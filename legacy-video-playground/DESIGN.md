# Design System Document: The Precision Playground

## 1. Overview & Creative North Star

### The Creative North Star: "The Kinetic Atelier"

This design system moves beyond the sterile "SaaS dashboard" aesthetic to create a high-end, editorial environment for video transformation. We treat the interface not as a grid of boxes, but as a **Kinetic Atelier**—a professional workshop that is as playful as it is precise.

By leveraging **Intentional Asymmetry** and **Tonal Depth**, we break the "template" look. We favor large, confident typographic scales juxtaposed against compact, hyper-functional utility components. The result is a platform that feels like a premium creative tool: lightweight, high-contrast, and surgically efficient.

---

## 2. Colors & Surface Logic

The palette is anchored by a sophisticated interplay between "Mint Green" (`primary_container`), "Soft Charcoal" (`on_surface`), and a crisp, layered neutral base.

### The "No-Line" Rule

**Explicit Instruction:** Designers are prohibited from using 1px solid borders to define sections or containers. Boundary definition must be achieved exclusively through:

1. **Background Color Shifts:** Placing a `surface_container_low` element against a `surface` background.
2. **Tonal Transitions:** Using the `surface_container` hierarchy to denote nesting.

### Surface Hierarchy & Nesting

Treat the UI as a series of physical layers—like stacked sheets of heavy-weight vellum.

- **Base:** `surface` (#f5f6f7) serves as the infinite canvas.
- **Secondary Workspace:** `surface_container_low` (#eff1f2) for sidebar or utility panels.
- **Active Modules:** `surface_container_highest` (#dadddf) or `surface_container_lowest` (#ffffff) for the most critical interactive cards.

### The Editorial Texture

While the user requested "no gradients," we achieve depth through **Atmospheric Blurring**. Use **Glassmorphism** for floating overlays (e.g., video export progress or tooltips) by applying a backdrop-blur to `surface_container_lowest` at 80% opacity. This prevents the "flat-paper" look from feeling "cheap."

---

## 3. Typography: The Editorial Voice

We utilize two distinct sans-serif families to balance character with utility.

- **The Voice (Plus Jakarta Sans):** Used for `display` and `headline` roles. This font’s geometric curves provide the "playful" energy.
- **The Engine (Manrope):** Used for `title`, `body`, and `label` roles. Its technical precision ensures "utility and efficiency" in dense video metadata contexts.

### Typography Scale Highlights

- **Display-LG (3.5rem):** Use for hero moments or empty-state calls to action.
- **Label-SM (0.6875rem):** Use for technical video data (frame rates, timestamps). Pair this with `on_surface_variant` (#595c5d) for a high-end, "dimmed" metadata look.

---

## 4. Elevation & Depth: Tonal Layering

Traditional drop shadows are replaced by **Tonal Lifting**.

1. **The Layering Principle:** To "lift" a component (like a video preview card), transition from `surface_container_low` to `surface_container_lowest`. The contrast between the soft grey and the pure white creates a natural optical lift.
2. **Ambient Shadows:** If a floating element (e.g., a context menu) requires a shadow, it must be an **Ambient Tint shadow**:

- **Color:** `on_surface` (#2c2f30) at 6% opacity.
- **Blur:** 24px - 40px (Extra-diffused).

3. **The "Ghost Border" Fallback:** For high-density inputs, use a **Ghost Border**—the `outline_variant` (#abadae) at 15% opacity. It provides just enough definition for accessibility without introducing "visual noise."

---

## 5. Components

### Buttons: The Tactile Trigger

- **Primary:** Background: `primary` (#006851), Text: `on_primary` (#c5ffe8).
- **Secondary:** Background: `secondary_container` (#e4e2e1), Text: `on_secondary_container` (#525251).
- **Styling:** Corner radius of `md` (0.75rem). Padding should be compact: `2.5` (0.5rem) vertical, `5` (1.1rem) horizontal.

### Input Fields: Utility First

- **Surface:** `surface_container_lowest` (#ffffff).
- **Interactive State:** On focus, the border (Ghost Border) shifts to `primary` at 40% opacity.
- **Forbid Dividers:** In lists of inputs, use `spacing-4` (0.9rem) gaps rather than lines.

### Video Playback & Scrubbing

- **Scrubber Bar:** Track uses `surface_container_highest`. The progress fill uses `primary_container` (#59f3c5) to provide that "minty" pop of color against the charcoal controls.
- **Roundedness:** All video thumbnails and viewports must use `lg` (1rem) corner radius for a friendly, playful feel.

### Chips: Metadata Efficiency

- **Action Chips:** Use `secondary_fixed` (#e4e2e1) with `label-md` Manrope.
- **Selection Chips:** On active, toggle to `primary_container` with `on_primary_container` (#005843) text.

---

## 6. Do’s and Don’ts

### Do

- **Do** embrace asymmetric whitespace. Let a sidebar be narrow while the main workspace breathes with `spacing-16` (3.5rem) margins.
- **Do** use `primary_container` (#59f3c5) as a highlight "ink"—use it for checkboxes, active radio states, and progress bars.
- **Do** make every click feel meaningful through micro-interactions: a subtle scale-down (0.98x) on click for all buttons.

### Don’t

- **Don't** use 100% black. Use `on_surface` (#2c2f30) for text to keep the "Soft Charcoal" vibe.
- **Don't** use standard "Material Design" blue or red for success/error if you can avoid it. Use our `error` (#b31b25) sparingly and keep the "Mint" as the hero of the success state.
- **Don't** clutter. If a piece of information isn't vital to the current video transformation step, hide it in a `surface_container_low` drawer.
