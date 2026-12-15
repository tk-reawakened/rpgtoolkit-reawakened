// Pick up Redcap Herb once.
if (demo_herb_redcap == 0)
{
    demo_herb_redcap = 1
    giveitem("herb-redcap.itm")
    mediaplay("sfx/demo-pickup.wav", { track: "sfx", loop: 0 })
    mwin("Found Redcap Herb!")
    wait()
    mwincls()
    eraseitem("source")
}
