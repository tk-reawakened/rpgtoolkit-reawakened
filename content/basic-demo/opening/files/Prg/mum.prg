// Mum, on her yoga mat. Talk to her with the activation key.
if (demo_lunch_given == 0)
{
    mwin("Rowan: Did you give Destiny my number?")
    mwin("Mum: She asked what you were doing.")
    mwin("Rowan: And?")
    mwin("Mum: I said you were between quests.")
    wait()
    mwincls()
    mwin("Rowan: I'm on annual leave.")
    mwin("Mum: Warriors do not take leave. Here, your Packed Lunch. Eat the apple.")
    wait()
    mwincls()
    giveitem("packed-lunch.itm")
    demo_lunch_given = 1
    mwin("You received a Packed Lunch.")
    wait()
    mwincls()
    end()
}

// Optional banter only once lunch has been given: the first-time exchange cannot replay (#4603).
if (demo_lunch_given == 1)
{
demo_mum_chats = demo_mum_chats + 1
if (demo_mum_chats > 4)
{
    demo_mum_chats = 1
}
if (demo_mum_chats == 1)
{
    mwin("Mum: Breathe in. Breathe out. Retrieve the thing.")
}
if (demo_mum_chats == 2)
{
    mwin("Mum: Do not ask about the knees.")
}
if (demo_mum_chats == 3)
{
    mwin("Mum: Did you eat the apple?")
}
if (demo_mum_chats == 4)
{
    mwin("Mum: Destiny seemed very organised. I approve.")
}
wait()
mwincls()
}
