// Home board enter program: runs each time this board is entered.
// The opening plays once. A saved game that already has it does not play it again.
if (demo_opening_done == 0)
{
    // Rowan's starting gear and supplies: ordinary items and gold.
    giveitem("fencing-foil.itm")
    giveitem("varsity-jacket.itm")
    equip("Rowan", 3, "fencing-foil.itm")
    equip("Rowan", 5, "varsity-jacket.itm")
    givegp(50)
    giveitem("health-potion.itm")
    giveitem("health-potion.itm")
    giveitem("health-potion.itm")

    mwin("Mum: Behold. A mighty warrior.")
    mwin("Rowan: Morning, Mum.")
    mwin("Mum: Warrior Two, specifically.")
    mwin("Rowan: What happened to Warrior One?")
    mwin("Mum: Knees.")
    wait()
    mwincls()

    mwin("The phone buzzes.")
    wait()
    mwincls()

    // The received message and the objective are saved as ordinary script variables.
    phone_msg_count = 3
    phone_msg_1_from$ = "Destiny"
    phone_msg_1_text$ = "hey. remember me? from high school?"
    phone_msg_2_from$ = "Destiny"
    phone_msg_2_text$ = "your mum. anyway the main macguffin is missing"
    phone_msg_3_from$ = "Destiny"
    phone_msg_3_text$ = "no i work at the council now. we've put it on the website"
    quest_main_stage = 1
    quest_main_title$ = "The Main MacGuffin Is Missin'"
    quest_main_objective$ = "Destiny says the school mascot is missing. Take Mum's Packed Lunch, then look into it."

    mwin("Destiny: " + phone_msg_1_text$)
    mwin("Rowan: How did you get this number?")
    mwin("Destiny: " + phone_msg_2_text$)
    wait()
    mwincls()
    mwin("Rowan: Is this a prophecy?")
    mwin("Destiny: " + phone_msg_3_text$)
    wait()
    mwincls()

    mwin("Rowan: Did you give Destiny my number?")
    mwin("Mum: She asked what you were doing.")
    mwin("Rowan: And?")
    mwin("Mum: I said you were between quests.")
    mwin("Rowan: I'm on annual leave.")
    wait()
    mwincls()

    mwin("New objective: " + quest_main_objective$)
    wait()
    mwincls()

    demo_lunch_given = 0
    demo_mum_chats = 0
    demo_opening_done = 1
}
