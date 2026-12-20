// Pick up Moonleaf Herb once.
if (demo_herb_moonleaf == 0)
{
    demo_herb_moonleaf = 1
    giveitem("herb-moonleaf.itm")
    mediaplay("sfx/demo-pickup.wav", { track: "sfx", loop: 0 })
    mwin("Found Moonleaf Herb!")
    wait()
    mwincls()
    eraseitem("source")
}
