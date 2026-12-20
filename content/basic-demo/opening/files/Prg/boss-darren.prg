// Boss encounter inside the rival clubhouse.
if (demo_boss_darren_cleared == 0)
{
    demo_darren_turn = 0
    demo_darren_charged = 0
    mwin("LORD SLIGHTLY INCONVENIENT: You've defeated my outer defences!")
    mwin("Rowan: Two slimes and a bat.")
    mwin("Darren: We're a lean organisation. Still wearing your little computer sports jacket?")
    wait()
    mwincls()
    mwin("The phone buzzes -- Destiny: don't let him expense the cape.")
    wait()
    mwincls()
    FightEnemy("darren.ene", "slime-attendant.ene", "boss-clubhouse.bkg")
}
