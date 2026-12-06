// BASIC DEMO! title screen: the start-up program (docs/design/basic-demo/title-contract.md).
//
// Fit the intact video to the whole viewport; overlay the controls inside the rainbow just below the scrolling words.
// The lower buttons pictured in the source video are outside the crop.
//
// New Game ends this program and the engine starts the game's first board. Continue offers the saved games through the
// stock picker and loads the chosen one through the ordinary Load. Quit asks the host to close the game.
// Settings changes the engine's shared preferences through its author-facing Settings model.

local(file)
local(act)
local(continueEnabled)
local(done)
local(note)
local(redraw)
local(newButton) = { x: 16, y: 431, w: 148, h: 19 }
local(continueButton) = { x: 169, y: 431, w: 148, h: 19 }
local(settingsButton) = { x: 322, y: 431, w: 77, h: 19 }
local(quitButton) = { x: 475, y: 431, w: 148, h: 19 }

backdropVideo("movies/basic-demo-classic.mp4", {
    loop: 1,
    rect: { x: 0, y: 0, w: 640, h: 480 },
    crop: { x: 13, y: 83, w: 1228, h: 832 },
    retry: { x: 404, y: 431, w: 66, h: 19 },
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
    titleButton("settings", "Settings", settingsButton, "", redraw)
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
    if (act == 2)
    {
        titleSettings()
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
    local(labelX)
    enabled = reason == ""
    uiItem(label, { id: id, enabled: enabled, value: reason, bounds: bounds })
    if (render == 1)
    {
        x = bounds.x
        y = bounds.y
        w = bounds.w
        h = bounds.h
        titleInk(22, 23, 32, 0)
        fillrect(x, y, x + w - 1, y + h - 1)
        if (enabled)
        {
            titleInk(179, 183, 202, 255)
            drawrect(x, y, x + w - 1, y + h - 1)
            titleInk(242, 243, 255, 255)
            fontsize(14)
            labelX = x + (w - gettextwidth(label)) / 2
            if (id == "settings" && settings.largecursor)
            {
                labelX = labelX + 4
            }
            pixeltext(labelX, y + 1, label)
        }
        else
        {
            titleInk(109, 111, 130, 255)
            drawrect(x, y, x + w - 1, y + h - 1)
            titleInk(172, 176, 193, 255)
            fontsize(10)
            pixeltext(x + (w - gettextwidth(label)) / 2, y, label)
            titleInk(207, 183, 128, 255)
            fontsize(8)
            pixeltext(x + (w - gettextwidth(reason)) / 2, y + 9, reason)
        }
    }
}

method titleInk(r, g, b, mono)
{
    if (settings.contrast == "high")
    {
        colorrgb(mono, mono, mono)
    }
    else
    {
        colorrgb(r, g, b)
    }
}

method titleSettings()
{
    local(entries) = settings.entries
    local(redraw) = 1
    local(done) = 0
    local(index)
    local(slot)
    local(y)
    local(entry)
    local(act)
    while (done == 0)
    {
        if (redraw)
        {
            clear()
            titleInk(18, 19, 28, 0)
            fillrect(112, 31, 527, 247)
            titleInk(179, 183, 202, 255)
            drawrect(112, 31, 527, 247)
            titleInk(242, 243, 255, 255)
            fontsize(22)
            pixeltext(131, 41, "Settings")
        }

        uiBegin("Settings", "dialog", 112, 31, 416, 217)
        index = 0
        slot = 0
        while (index < entries.length)
        {
            entry = entries[index]
            y = 71 + index * 28
            if (entry.kind == "range")
            {
                uiItem(entry.label, { id: entry.id, role: "text", enabled: 0, value: entry.displayvalue, bounds: { x: 130, y: y, w: 226, h: 24 } })
                if (redraw)
                {
                    titleInk(242, 243, 255, 255)
                    fontsize(16)
                    pixeltext(144, y + 3, entry.label)
                    pixeltext(310, y + 3, entry.displayvalue)
                }
                titleSettingRow(entry.id + "-down", "Quieter", entry.displayvalue, 366, y, 69, redraw)
                titleSettingRow(entry.id + "-up", "Louder", entry.displayvalue, 441, y, 69, redraw)
                slot = slot + 3
            }
            else
            {
                titleSettingRow(entry.id, entry.label, entry.displayvalue, 130, y, 380, redraw)
                slot = slot + 1
            }
            index = index + 1
        }
        titleSettingRow("reset", "Reset to Defaults", "", 130, 214, 197, redraw)
        titleSettingRow("back", "Back", "", 419, 214, 91, redraw)
        uiEnd()
        redraw = 0

        act = uiActivated()
        if (uiCancelled() || act == slot + 1)
        {
            done = 1
        }
        else if (act >= 0)
        {
            if (act == slot)
            {
                settings.reset()
            }
            else
            {
                titleChangeSetting(entries, act)
            }
            entries = settings.entries
            redraw = 1
        }
        if (done == 0)
        {
            delay(0.016)
        }
    }
}

method titleChangeSetting(entries, slot)
{
    local(index) = 0
    local(entry)
    while (index < entries.length)
    {
        entry = entries[index]
        if (entry.kind == "range")
        {
            if (slot == 1)
            {
                settings.adjust(entry.id, -entry.step)
                return 0
            }
            if (slot == 2)
            {
                settings.adjust(entry.id, entry.step)
                return 0
            }
            slot = slot - 3
        }
        else
        {
            if (slot == 0)
            {
                settings.cycle(entry.id)
                return 0
            }
            slot = slot - 1
        }
        index = index + 1
    }
}

method titleSettingRow(id, label, value, x, y, w, redraw)
{
    uiItem(label, { id: id, value: value, bounds: { x: x, y: y, w: w, h: 24 } })
    if (redraw)
    {
        titleInk(31, 33, 45, 0)
        fillrect(x, y, x + w - 1, y + 23)
        titleInk(138, 142, 166, 255)
        drawrect(x, y, x + w - 1, y + 23)
        titleInk(242, 243, 255, 255)
        if (w == 69)
        {
            fontsize(14)
        }
        else
        {
            fontsize(16)
        }
        pixeltext(x + 14, y + 3, label)
        if (w == 380)
        {
            pixeltext(x + w - 10 - gettextwidth(value), y + 3, value)
        }
    }
}
