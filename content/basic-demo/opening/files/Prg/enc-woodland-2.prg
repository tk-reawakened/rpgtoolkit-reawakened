// Visible encounter 2 guarding the rival clubhouse.
if (demo_enc_woodland_2 == 0)
{
    mwin("Clubhouse Guards: None shall pass without a visitor badge!")
    wait()
    mwincls()
    FightEnemy("slime-guard.ene", "bat-guard.ene", "woodland-battle.bkg")
}
