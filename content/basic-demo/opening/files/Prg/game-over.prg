// Defeat handler (`start.gameOverPrg`): warns clearly about unsaved progress and offers Load Save or Restart.
// The game-over cue plays once over the menu; loading a save or restarting starts that board's own music.
mediaplay("music/demo-game-over.mid", { track: "music", loop: 0 })
local(file)
local(act)
local(note) = ""
local(redraw) = 1
local(done) = 0
local(loadBtn) = { x: 150, y: 268, w: 150, h: 32 }
local(restartBtn) = { x: 340, y: 268, w: 150, h: 32 }
while (done == 0)
{
    if (redraw == 1)
    {
        clear()
        colorrgb(16, 18, 28)
        fillrect(0, 0, 639, 479)
        colorrgb(245, 224, 150)
        fontsize(20)
        pixeltext(230, 148, "PARTY DEFEATED")
        colorrgb(235, 238, 250)
        fontsize(12)
        pixeltext(122, 196, "Unsaved progress since your last save will be lost.")
        if (note != "")
        {
            colorrgb(255, 196, 130)
            pixeltext(170, 228, note)
        }
    }
    uiBegin("gameover", "menu", 150, 268, 340, 32)
    uiItem("Load Save", { id: "load", enabled: 1, value: "", bounds: loadBtn })
    uiItem("Restart Game", { id: "restart", enabled: 1, value: "", bounds: restartBtn })
    if (redraw == 1)
    {
        colorrgb(34, 40, 64)
        fillrect(150, 268, 299, 299)
        fillrect(340, 268, 489, 299)
        colorrgb(184, 192, 220)
        drawrect(150, 268, 299, 299)
        drawrect(340, 268, 489, 299)
        colorrgb(248, 250, 255)
        fontsize(14)
        pixeltext(182, 276, "Load Save")
        pixeltext(358, 276, "Restart Game")
    }
    uiEnd()
    redraw = 0
    act = uiActivated()
    if (act == 0)
    {
        clear()
        colorrgb(0, 0, 0)
        fillrect(0, 0, 639, 479)
        file = dirsav("Load Save", false, 15, 0, "")
        if (file != "CANCEL")
        {
            if (load(file) == 1)
            {
                end()
            }
            note = "That save could not be loaded."
        }
        redraw = 1
    }
    if (act == 1)
    {
        reset()
        done = 1
    }
    delay(0.016)
}
