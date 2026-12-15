// One-time side-path treasure chest.
if (demo_chest_pendant == 0)
{
    demo_chest_pendant = 1
    giveitem("pendant-potential.itm")
    mediaplay("sfx/demo-pickup.wav", { track: "sfx", loop: 0 })
    mwin("Opened the chest! Received Pendant of Slightly More Potential (+6 SMP, +1 DP).")
    wait()
    mwincls()
    eraseitem("source")
}
