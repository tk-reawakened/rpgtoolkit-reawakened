// BASIC DEMO! title screen: the start-up program (docs/design/basic-demo/title-contract.md).
//
// Fit the intact video to the whole viewport; overlay the controls inside the rainbow just below the scrolling words.
// The lower buttons pictured in the source video are outside the crop.
//
// New Game ends this program and the engine starts the game's first board. Continue offers the saved games through the
// stock picker and loads the chosen one through the ordinary Load. Quit asks the host to close the game. Settings
// stays dimmed until the shared settings surface exists (#1104). The browser can already suppress motion using
// its system preference; the shared in-game preference query (#1102) is separate.

local(file)
local(act)
local(continueEnabled)
local(done)
local(note)
local(redraw)
local(newButton) = { x: 16, y: 431, w: 148, h: 19 }
local(continueButton) = { x: 169, y: 431, w: 148, h: 19 }
local(settingsButton) = { x: 322, y: 431, w: 148, h: 19 }
local(quitButton) = { x: 475, y: 431, w: 148, h: 19 }

backdropVideo("movies/basic-demo-classic.mp4", {
    loop: 1,
    rect: { x: 0, y: 0, w: 640, h: 480 },
    crop: { x: 13, y: 83, w: 1228, h: 832 },
    retry: settingsButton,
    poster: "movies/basic-demo-poster.png"
})

continueEnabled = titleHasSave()

done = 0
note = ""
redraw = 1
while (done == 0)
{
    if (redraw == 1)
    {
        clear()
        if (note != "")
        {
            fontsize(9)
            colorrgb(255, 216, 134)
            pixeltext((640 - gettextwidth(note)) / 2, 470, note)
        }
    }

    uiBegin("title", "menu", 16, 431, 607, 19)
    titleButton("new", "New Game", newButton, "", redraw)
    if (continueEnabled == 0)
    {
        titleButton("continue", "Continue", continueButton, "no saved game", redraw)
    }
    else
    {
        titleButton("continue", "Continue", continueButton, "", redraw)
    }
    titleButton("settings", "Settings", settingsButton, "shared settings unavailable", redraw)
    titleButton("quit", "Quit", quitButton, "", redraw)
    uiEnd()
    redraw = 0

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
        continueEnabled = titleHasSave()
        redraw = 1
    }
    if (act == 3)
    {
        // The host decides whether to close the window or return to its start.
        quitGame()
    }
    delay(0.016)
}

backdropStop()
clear()
end()

// Match the stock picker's `saved/` + nonempty name + `.sav` filter. The load itself checks file validity.
method titleHasSave()
{
    local(saves)
    local(i)
    local(name)
    saves = savelist()
    i = 0
    while (i < saves.length)
    {
        name = saves[i].name
        if (len(name) > 10 && left(name, 6) == "saved/" && right(name, 4) == ".sav")
        {
            return 1
        }
        i = i + 1
    }
    return 0
}

// Both the painted rectangle and the hit target come from the same placement.
method titleButton(id, label, bounds, reason, render)
{
    local(x)
    local(y)
    local(w)
    local(h)
    local(enabled)
    enabled = reason == ""
    uiItem(label, { id: id, enabled: enabled, value: reason, bounds: bounds })
    if (render == 1)
    {
        x = bounds.x
        y = bounds.y
        w = bounds.w
        h = bounds.h
        colorrgb(22, 23, 32)
        fillrect(x, y, x + w - 1, y + h - 1)
        if (enabled)
        {
            colorrgb(179, 183, 202)
            drawrect(x, y, x + w - 1, y + h - 1)
            colorrgb(242, 243, 255)
            fontsize(14)
            pixeltext(x + (w - gettextwidth(label)) / 2, y + 1, label)
        }
        else
        {
            colorrgb(109, 111, 130)
            drawrect(x, y, x + w - 1, y + h - 1)
            colorrgb(172, 176, 193)
            fontsize(10)
            pixeltext(x + (w - gettextwidth(label)) / 2, y, label)
            colorrgb(207, 183, 128)
            fontsize(8)
            pixeltext(x + (w - gettextwidth(reason)) / 2, y + 9, reason)
        }
    }
}
