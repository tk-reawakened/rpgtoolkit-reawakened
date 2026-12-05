// Home board enter program: runs each time this board is entered.
// The opening plays once. A saved game that already has it does not play it again.
if (demo_opening_done == 0)
{
    // Rowan's starting gear: ordinary items in the inventory, then equipped.
    giveitem("fencing-foil.itm")
    giveitem("varsity-jacket.itm")
    equip("Rowan", 3, "fencing-foil.itm")
    equip("Rowan", 5, "varsity-jacket.itm")

    mwin("Mum: Behold. A mighty warrior.")
    mwin("Rowan: Morning, Mum.")
    wait()
    mwincls()
    mwin("Mum: Warrior Two, specifically.")
    mwin("Rowan: What happened to Warrior One?")
    mwin("Mum: Knees.")
    wait()
    mwincls()

    mwin("Rowan's phone buzzes.")
    wait()
    mwincls()

    // The message and the objective are saved as ordinary script variables.
    phone_msg_count = 1
    phone_msg_1_from$ = "Destiny"
    phone_msg_1_text$ = "hey. remember me? from high school? your mum gave me this number. anyway the main macguffin is missing. we have put it on the council website"
    quest_main_stage = 1
    quest_main_title$ = "The Main MacGuffin Is Missin'"
    quest_main_objective$ = "Destiny says the school mascot is missing. Take Mum's Packed Lunch, then look into it."

    mwin("Destiny: hey. remember me? from high school?")
    mwin("Destiny: your mum gave me this number. anyway the main macguffin is missing.")
    mwin("Destiny: we have put it on the council website")
    wait()
    mwincls()
    mwin("Rowan: Is this a prophecy?")
    mwin("New objective: " + quest_main_objective$)
    wait()
    mwincls()

    demo_opening_done = 1
}
