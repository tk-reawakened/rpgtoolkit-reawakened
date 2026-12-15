// Shopkeeper: first-visit line, optional 3-herb quest exchange, and stock shop.
if (demo_shop_intro == 0)
{
    demo_shop_intro = 1
    mwin("Shopkeeper: For your journey.")
    mwin("Rowan: The woods are right there.")
    mwin("Shopkeeper: Then pace yourself.")
    wait()
    mwincls()
}
if (demo_herb_quest_stage < 2)
{
    if (itemcount("herb-moonleaf.itm") >= 1 && itemcount("herb-redcap.itm") >= 1 && itemcount("herb-sunbell.itm") >= 1)
    {
        takeitem("herb-moonleaf.itm")
        takeitem("herb-redcap.itm")
        takeitem("herb-sunbell.itm")
        giveitem("health-potion.itm")
        giveitem("health-potion.itm")
        demo_herb_quest_stage = 2
        mediaplay("sfx/demo-quest.wav", { track: "sfx", loop: 0 })
        mwin("Shopkeeper: Moonleaf, Redcap, and Sunbell! Fresh sprigs. Here are two Health Potions on the house.")
        wait()
        mwincls()
    }
    else
    {
        if (demo_herb_quest_stage == 0)
        {
            demo_herb_quest_stage = 1
            mwin("Shopkeeper: Three sprigs in the woods -- Moonleaf, Redcap, and Sunbell. They're the plants that look collectable. Bring all three for two free Health Potions!")
            wait()
            mwincls()
        }
    }
}
CallShop("health-potion.itm", "magic-tonic.itm")
