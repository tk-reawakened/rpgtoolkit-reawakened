// Pick up Sunbell Herb once.
if (demo_herb_sunbell == 0)
{
    demo_herb_sunbell = 1
    giveitem("herb-sunbell.itm")
    mediaplay("sfx/demo-pickup.wav", { track: "sfx", loop: 0 })
    mwin("Found Sunbell Herb!")
    wait()
    mwincls()
    eraseitem("source")
}
