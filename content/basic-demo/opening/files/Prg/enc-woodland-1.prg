// Visible encounter 1 on the woodland trail.
if (demo_enc_woodland_1 == 0)
{
    mwin("Slime: We were told this was a non-combat role.")
    wait()
    mwincls()
    FightEnemy("slime-scout.ene", "woodland-battle.bkg")
}
