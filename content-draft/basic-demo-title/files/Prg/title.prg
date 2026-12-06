// BASIC DEMO! title screen: the start-up program (docs/design/basic-demo/title-contract.md).
//
// The host plays the owner's unedited video and its mix beneath the engine-owned stationary panel.
// The four rectangles match the supplied buttons and remain usable before playback begins.
//
// New Game ends this program and the engine starts the game's first board. Continue offers the saved games through the
// stock picker and loads the chosen one through the ordinary Load. Quit asks the host to close the game. Settings
// stays dimmed until the shared settings surface exists (#1104); reduced motion is read once the shared preference
// query exists (#1102), see the title contract.

local(file)
local(choice)
local(act)
local(saves)
local(candidates)
local(index)
local(name)
local(done)
local(note)
local(redraw)
local(focus)
local(shown)

backdropVideo("movies/basic-demo-classic.mp4", {
    loop: 1,
    fit: "cover",
    rect: { x: 64, y: 0, w: 511, h: 346 },
    crop: { x: 13, y: 83, w: 1228, h: 832 },
    poster: "movies/basic-demo-poster.png"
})

// A candidate save is a listed name; whether it is valid is only known by loading it, which Continue does through the
// normal path and which refuses a bad one without touching the live game.
saves = savelist()

done = 0
note = ""
redraw = 1
shown = 0
while (done == 0)
{
    // The still draws New Game as the focused button. Once another control has focus that mark would be stale, so the
    // same button is drawn without it, and the engine's own focus ring marks the control that has focus.
    focus = uiSelection()
    if (focus < 0)
    {
        focus = 0
    }
    if (focus != shown)
    {
        shown = focus
        redraw = 1
    }

    // Only a save the stock picker will list (`*.sav`) enables Continue; any other blob in the save area does not.
    candidates = 0
    index = 0
    while (index < saves.length)
    {
        name = lcase(saves[index].name)
        // The stock picker lists exactly `saved/` + a non-empty name + `.sav`; `slot.sav.bak` is not a save.
        if (len(name) > 10)
        {
            if (left(name, 6) == "saved/")
            {
                if (right(name, 4) == ".sav")
                {
                    candidates = candidates + 1
                }
            }
        }
        index = index + 1
    }

    // Redraw the stationary panel on change. The cleared upper area is transparent to the native video.
    // Dim disabled buttons on the panel and explain why they cannot be used.
    if (redraw == 1)
    {
        redraw = 0
        clear()
        setimage("title/title-panel.png", 64, 346, 511, 134)
        if (shown != 0)
        {
            setimage("title/new-game-idle.png", 76, 424, 130, 42)
        }
        fontsize(10)
        colorrgb(238, 214, 128)
        if (candidates == 0)
        {
            setimagetranslucent("title/dim.png", 214, 427, 114, 36)
            setimagetranslucent("title/dim.png", 214, 427, 114, 36)
            pixeltext(222, 464, "no saved game")
        }
        setimagetranslucent("title/dim.png", 340, 427, 109, 36)
        setimagetranslucent("title/dim.png", 340, 427, 109, 36)
        pixeltext(352, 464, "unavailable")
        if (note != "")
        {
            pixeltext(196, 366, note)
        }
    }

    uiBegin("title", "menu", 79, 427, 480, 36)
    uiItem("New Game", { id: "new", bounds: { x: 79, y: 427, w: 124, h: 36 } })
    if (candidates == 0)
    {
        uiItem("Continue", { id: "continue", enabled: 0, value: "Unavailable: there is no saved game yet.", bounds: { x: 214, y: 427, w: 114, h: 36 } })
    }
    else
    {
        uiItem("Continue", { id: "continue", bounds: { x: 214, y: 427, w: 114, h: 36 } })
    }
    uiItem("Settings", { id: "settings", enabled: 0, value: "Unavailable: the shared settings screen is not part of this build yet.", bounds: { x: 340, y: 427, w: 109, h: 36 } })
    uiItem("Quit", { id: "quit", bounds: { x: 459, y: 427, w: 100, h: 36 } })
    uiEnd()

    act = uiActivated()
    if (act == 0)
    {
        done = 1
    }
    if (act == 1)
    {
        // Cover the title while the stock picker is open; the native stream keeps its place.
        clear()
        colorrgb(0, 0, 0)
        fillrect(0, 0, 639, 479)
        file = dirsav("Continue", false, 15, 0, "")
        if (file != "CANCEL")
        {
            // A successful Load returns 1 to the calling thread over the restored game; leave at once so no cleanup
            // runs on it (clearing its drawing or ending a same-numbered animation). A refusal returns 0.
            if (load(file) == 1)
            {
                end()
            }
            note = "That save could not be loaded. Your saves are unchanged."
        }
        saves = savelist()
        redraw = 1
    }
    if (act == 3)
    {
        // The host decides what closing means; a browser page cannot close itself, so the title stays usable.
        quitGame()
    }
    delay(0.016)
}

backdropStop()
clear()
end()
