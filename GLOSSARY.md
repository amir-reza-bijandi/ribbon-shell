# Ribbon Shell

Scrollable tiling for GNOME Shell with a vertical sidebar that shows where every window is.

## Language

**Ribbon Shell**:
The extension as a whole.
_Avoid_: RibbonWM, PaperWM (except for the upstream project)

**Sidebar**:
GNOME's panel turned vertical on the left edge of the primary monitor, with its **Cards**, the **Map** and the indicators.
_Avoid_: Top bar, dock, taskbar

**Map**:
The part of the **Sidebar** that shows every workspace and its windows.
_Avoid_: Minimap (upstream's name for the alt-tab style strip preview), overview

**Row**:
One workspace in the **Map**.

**Strip**:
The horizontal sequence of tiled columns on a workspace.
_Avoid_: Ribbon, tape

**Column**:
One position on the **Strip**, holding one or more stacked windows.

**Space**:
The per-workspace tiling state in code; a workspace and its **Strip**.

**Card**:
A boxed section of the **Sidebar**: clock, media, notifications.

**Collapsed**:
The narrow, icon-only form of the **Sidebar**.
