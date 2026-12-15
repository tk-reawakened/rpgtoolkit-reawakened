// Woodland enter program: hide any collectibles, companion NPC, or cleared encounters from saved progress.
if (demo_herb_moonleaf == 1)
{
    eraseitem("herb-moonleaf-pickup.itm")
}
if (demo_herb_redcap == 1)
{
    eraseitem("herb-redcap-pickup.itm")
}
if (demo_herb_sunbell == 1)
{
    eraseitem("herb-sunbell-pickup.itm")
}
if (demo_chest_pendant == 1)
{
    eraseitem("pendant-chest.itm")
}
if (demo_enc_woodland_1 == 1)
{
    eraseitem("slime-patrol.itm")
}
if (demo_pip_recruited == 1)
{
    eraseitem("pip-npc.itm")
}
if (demo_enc_woodland_2 == 1)
{
    eraseitem("woodland-ambush.itm")
}
