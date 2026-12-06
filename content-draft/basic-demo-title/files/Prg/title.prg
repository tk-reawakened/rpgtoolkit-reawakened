// BASIC DEMO! title screen: the start-up program (docs/design/basic-demo/title-contract.md).
//
// The picture is the owner's chosen title still, scaled once to fit the 640 by 480 view (511 pixels wide, so it sits 64
// pixels in from each side). The rainbow rim and the rainbow wave are two looping animations cut from the owner's chosen
// video; they sit on the still, so the still alone is the readable still composition. The four buttons are the ones
// printed on the still: this program declares them as one navigable surface on the same rectangles, so the keyboard,
// a controller and the pointer all work from the first frame and nothing about them ever moves.
//
// New Game ends this program and the engine starts the game's first board. Continue offers the saved games through the
// stock picker and loads the chosen one through the ordinary Load. Quit asks the host to close the game. Settings
// stays dimmed until the shared settings surface exists (#1104); reduced motion is read once the shared preference
// query exists (#1102), see the title contract.

local(file)
local(choice)
local(act)
local(rim)
local(wave)
local(saves)
local(candidates)
local(index)
local(done)
local(note)
local(redraw)
local(focus)
local(shown)

// Music: the owner's chosen arrangement, looping on the music track.
mediaplay("music/neon-classic-rebalanced.mid", { track: "music", loop: true })

// Motion: one cycle of each rainbow layer, kept running by the engine on top of the still.
rim = pinnedanimation("title/rainbow-rim.anm", 64, 0, true)
wave = pinnedanimation("title/rainbow-wave.anm", 70, 98, true)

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
        if (instr(saves[index].name, ".sav") > 0)
        {
            candidates = candidates + 1
        }
        index = index + 1
    }

    // The picture is drawn when something it shows changes, not every frame: a translucent dim laid on again each frame
    // would keep darkening. Continue and Settings that cannot be used are dimmed on the still and say why beneath.
    if (redraw == 1)
    {
        redraw = 0
        clear()
        colorrgb(0, 0, 0)
        fillrect(0, 0, 639, 479)
        setimage("title/title-base.png", 64, 0, 511, 480)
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
        // The stock picker draws into the render-now overlay; the title's pinned layers sit above it, so they are
        // hidden for the picker and shown again when it closes.
        showpinnedanimation(rim, false)
        showpinnedanimation(wave, false)
        file = dirsav("Continue", false, 15, 0, "")
        showpinnedanimation(rim, true)
        showpinnedanimation(wave, true)
        if (file != "CANCEL")
        {
            // `load` answers no usable value on a successful load: the engine replaces the game and continues this
            // thread over the loaded board, so only a refusal reaches the lines after it with the live state intact.
            // A marker written just before the call tells the two apart: after a load it is gone with the old state.
            title_load_probe = 1
            load(file)
            if (title_load_probe != 1)
            {
                // The load replaced the game and resumed this thread over the loaded board. Leave at once: any
                // cleanup would run on the restored game (clearing its drawing or ending a same-numbered animation).
                end()
            }
            title_load_probe = 0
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

endanimation(rim)
endanimation(wave)
clear()
if (done == 1)
{
    mediastop("music")
}
end()
